-- Fork Transmission: Supabase schema.
-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
-- Safe to run again (uses IF NOT EXISTS / OR REPLACE where possible).

-- ---------------------------------------------------------------------------
-- Editors: only users listed here can moderate the library or edit bulletins.
-- Add one with:  insert into public.editors (user_id, name)
--                select id, 'Their name' from auth.users where email = 'them@example.org';
-- ---------------------------------------------------------------------------
create table if not exists public.editors (
  user_id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);

create or replace function public.is_editor()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.editors where user_id = auth.uid());
$$;

alter table public.editors enable row level security;
drop policy if exists "editors read editors" on public.editors;
create policy "editors read editors" on public.editors
  for select to authenticated using (public.is_editor());

-- ---------------------------------------------------------------------------
-- Research and reports library.
-- ---------------------------------------------------------------------------
create table if not exists public.library_items (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 3 and 300),
  author_org text not null check (char_length(author_org) between 2 and 300),
  year int not null check (year between 1900 and 2100),
  language text not null check (language in ('my', 'en', 'other')),
  description text not null check (char_length(description) between 10 and 2000),
  source_url text check (source_url is null or source_url ~* '^https?://'),
  topic text,
  region text,
  uploader_contact text check (uploader_contact is null or char_length(uploader_contact) <= 200),
  file_path text not null check (file_path ~ '^pending/[0-9a-f-]{36}\.pdf$'),
  file_size bigint,
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  reject_reason text,
  scan_status text check (scan_status in ('clean', 'infected', 'error')),
  published_path text,
  created_at timestamptz not null default now(),
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz
);

alter table public.library_items enable row level security;

-- The public may only submit new pending items (no reviewer fields).
drop policy if exists "public submits pending" on public.library_items;
create policy "public submits pending" on public.library_items
  for insert to anon, authenticated
  with check (
    file_path = 'pending/' || id::text || '.pdf'
    and status = 'pending' and reject_reason is null and scan_status is null
    and published_path is null and reviewed_by is null and reviewed_at is null
  );

drop policy if exists "editors read all" on public.library_items;
create policy "editors read all" on public.library_items
  for select to authenticated using (public.is_editor());

drop policy if exists "editors update" on public.library_items;
create policy "editors update" on public.library_items
  for update to authenticated using (public.is_editor()) with check (public.is_editor());

-- Public view of verified items only, without the uploader's contact.
create or replace view public.library_public as
  select id, title, author_org, year, language, description, source_url, topic, region,
         published_path, file_size, reviewed_at
  from public.library_items
  where status = 'verified' and published_path is not null;
grant select on public.library_public to anon, authenticated;

-- Simple global rate limit on uploads (no IP addresses are stored).
create or replace function public.library_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from public.library_items where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many uploads right now. Please try again later.';
  end if;
  return new;
end;
$$;
drop trigger if exists library_rate_limit on public.library_items;
create trigger library_rate_limit before insert on public.library_items
  for each row execute function public.library_rate_limit();

-- ---------------------------------------------------------------------------
-- Bulletin edits by editors. The sync job copies these into the published
-- bulletin files and rebuilds the site.
-- ---------------------------------------------------------------------------
create table if not exists public.bulletin_overrides (
  bulletin_date date primary key,
  text jsonb not null,                       -- {"en":{"short","long"},"my":{"short","long"}}
  status text not null default 'published' check (status in ('published', 'held')),
  regenerate_audio boolean not null default false,
  recorded_audio_path text,                  -- editor-uploaded MP3 in the "recordings" bucket
  edited_by uuid references auth.users (id),
  editor_name text,
  updated_at timestamptz not null default now()
);

alter table public.bulletin_overrides enable row level security;
drop policy if exists "editors manage overrides" on public.bulletin_overrides;
create policy "editors manage overrides" on public.bulletin_overrides
  for all to authenticated using (public.is_editor()) with check (public.is_editor());

-- ---------------------------------------------------------------------------
-- Edit log: every change to a bulletin or library item (who, when, what).
-- ---------------------------------------------------------------------------
create table if not exists public.edit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  editor_id uuid,
  editor_name text,
  table_name text not null,
  record_id text not null,
  action text not null,
  changes jsonb
);

alter table public.edit_log enable row level security;
drop policy if exists "editors read log" on public.edit_log;
create policy "editors read log" on public.edit_log
  for select to authenticated using (public.is_editor());

create or replace function public.log_edit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  diff jsonb := '{}'::jsonb;
  k text;
  rid text;
begin
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(to_jsonb(new)) loop
      if to_jsonb(new) -> k is distinct from to_jsonb(old) -> k and k not in ('updated_at') then
        diff := diff || jsonb_build_object(k, jsonb_build_object('old', to_jsonb(old) -> k, 'new', to_jsonb(new) -> k));
      end if;
    end loop;
  else
    diff := to_jsonb(new);
  end if;
  rid := coalesce(to_jsonb(new) ->> 'id', to_jsonb(new) ->> 'bulletin_date');
  -- Public submissions (no signed-in user) are logged as "submitted".
  insert into public.edit_log (editor_id, editor_name, table_name, record_id, action, changes)
  values (
    auth.uid(),
    (select name from public.editors where user_id = auth.uid()),
    tg_table_name, rid,
    case when auth.uid() is null and tg_op = 'INSERT' then 'submitted' else lower(tg_op) end,
    case when tg_table_name = 'library_items' and tg_op = 'INSERT' then diff - 'uploader_contact' else diff end
  );
  return new;
end;
$$;

drop trigger if exists log_library on public.library_items;
create trigger log_library after insert or update on public.library_items
  for each row execute function public.log_edit();
drop trigger if exists log_overrides on public.bulletin_overrides;
create trigger log_overrides after insert or update on public.bulletin_overrides
  for each row execute function public.log_edit();

-- ---------------------------------------------------------------------------
-- Storage buckets.
--   uploads    (private): public submissions land in pending/, max 20 MB, PDF only
--   library    (public):  cleaned, verified PDFs copied here by the sync job
--   recordings (private): editor-uploaded MP3 voice recordings
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('uploads', 'uploads', false, 20971520, array['application/pdf']),
  ('library', 'library', true, 20971520, array['application/pdf']),
  ('recordings', 'recordings', false, 10485760, array['audio/mpeg'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "public uploads pending pdf" on storage.objects;
create policy "public uploads pending pdf" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'uploads'
    and (storage.foldername(name))[1] = 'pending'
    and lower(storage.extension(name)) = 'pdf'
  );

drop policy if exists "editors read uploads" on storage.objects;
create policy "editors read uploads" on storage.objects
  for select to authenticated
  using (bucket_id in ('uploads', 'recordings') and public.is_editor());

drop policy if exists "editors manage recordings" on storage.objects;
create policy "editors manage recordings" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'recordings' and public.is_editor());

drop policy if exists "editors update recordings" on storage.objects;
create policy "editors update recordings" on storage.objects
  for update to authenticated
  using (bucket_id = 'recordings' and public.is_editor());

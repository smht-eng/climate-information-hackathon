// Small fetch wrapper with timeout and retries. Upstream feeds (and some VPN
// links) drop connections now and then, so every fetcher goes through here.

const UA = "ForkTransmission/0.1 (+https://github.com/smht-eng/climate-information-hackathon)";

export async function httpGet(url, { timeoutMs = 45000, retries = 3, headers = {} } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status >= 500 || res.status === 429) {
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.ok) {
        const body = await res.text();
        const err = new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
        // Some servers (e.g. GDACS) report their own timeouts as 4xx; retry those.
        err.noRetry = !/timeout|timed out/i.test(body);
        throw err;
      }
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (err.noRetry || attempt === retries) break;
      // Rate limits (Open-Meteo free tier is per minute): wait out the minute.
      const wait = /HTTP 429/.test(err.message) ? 65000 : 1500 * (attempt + 1);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw lastErr;
}

export async function httpGetJson(url, opts) {
  return JSON.parse(await httpGet(url, opts));
}

// Text-to-speech behind a small interface so the provider can be swapped
// (e.g. for recorded human voice uploads by editors later).
//
// A provider is { name, available(): boolean, synthesize(text): Promise<Buffer> }.

const escapeXml = (s) => s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]);

// One paragraph per line of the long text, with a pause between regions.
export function buildSsml(text, voice) {
  const paras = text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const body = paras.map((p) => `<p>${escapeXml(p)}</p>`).join('<break time="600ms"/>');
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="my-MM"><voice name="${voice}">${body}</voice></speak>`;
}

export function azureProvider(project, env = process.env) {
  const key = env.AZURE_SPEECH_KEY;
  const region = env.AZURE_SPEECH_REGION;
  return {
    name: "azure",
    available: () => !!(key && region),
    async synthesize(text) {
      const res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": key,
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": project.tts.format,
          "User-Agent": "ForkTransmission",
        },
        body: buildSsml(text, project.tts.voice),
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) throw new Error(`Azure TTS HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

export function getProvider(project, env = process.env) {
  if (project.tts.provider === "azure") return azureProvider(project, env);
  return { name: "none", available: () => false, synthesize: async () => { throw new Error("TTS disabled"); } };
}

/**
 * Azure AI Speech (text to speech). Free tier F0: 500,000 characters a month; paid S0: $15 per million (Dec 2026).
 * Docs: learn.microsoft.com/azure/ai-services/speech-service/rest-text-to-speech
 */
export const AZURE_FREE_CHARS = 500_000;
export const AZURE_USD_PER_MILLION = 15;

/** HD voices, pay-as-you-go. */
export const AZURE_HD_USD_PER_MILLION = 22;

/** `hd`: the most natural voices; they take no rate or pitch (the site slows the playback down instead). */
type AzureVoice = { name: string; pitch?: string; hd?: true };
const hd = (name: string): AzureVoice => ({ name: `en-US-${name}:DragonHDLatestNeural`, hd: true });

/** A voice whose own language gives the accent (a Russian voice reading English sounds like a Russian speaker). */
const VOICES: Record<string, AzureVoice> = {
  // Multilingual: the same Асель speaks English and Russian.
  assel: { name: 'en-US-AvaMultilingualNeural' },
  'emma-hd': hd('Emma'),
  ava: hd('Ava'),
  jenny: hd('Jenny'),
  serena: hd('Serena'),
  andrew: hd('Andrew'),
  brian: hd('Brian'),
  adam: hd('Adam'),
  // Set aside since 2026-12-23 (`hidden` in partners.ts).
  james: { name: 'en-GB-RyanNeural' },
  emma: { name: 'en-GB-SoniaNeural' },
  mike: { name: 'en-US-GuyNeural' },
  dmitry: { name: 'ru-RU-DmitryNeural' },
  magomed: { name: 'ru-RU-DmitryNeural', pitch: '-12%' },
  andy: { name: 'zh-CN-YunxiNeural' },
  akar: { name: 'en-IN-PrabhatNeural' },
  sakura: { name: 'ja-JP-NanamiNeural' },
  ken: { name: 'ko-KR-InJoonNeural' },
  saleh: { name: 'ar-SA-HamedNeural' },
  jose: { name: 'es-ES-AlvaroNeural' },
  antoine: { name: 'fr-FR-HenriNeural' },
  ran: { name: 'en-PH-JamesNeural' },
  charlie: { name: 'en-AU-WilliamNeural' },
};
/** Kazakh words are read by a Kazakh voice; the English inside the line stays with the partner's own voice. */
const KAZAKH: AzureVoice = { name: 'kk-KZ-AigulNeural' };

export type VoiceLang = 'en' | 'ru' | 'kk';

export const azureVoice = (partner: string): AzureVoice | undefined => VOICES[partner];

const xml = (s: string) =>
  s
    // Characters XML 1.0 does not allow would make Azure refuse the whole line.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/** Splits a line into Cyrillic and Latin runs; numbers and punctuation stay with the words before them. */
export function byScript(text: string): { cyrillic: boolean; text: string }[] {
  const runs: { cyrillic: boolean; text: string }[] = [];
  let lead = '';
  for (const part of text.match(/\S+\s*/g) ?? []) {
    const cyrillic = /\p{Script=Cyrillic}/u.test(part);
    const last = runs.at(-1);
    if (!cyrillic && !/\p{Script=Latin}/u.test(part)) {
      if (last) last.text += part;
      else lead += part;
    } else if (last?.cyrillic === cyrillic) last.text += part;
    else {
      runs.push({ cyrillic, text: lead + part });
      lead = '';
    }
  }
  return runs.length ? runs : [{ cyrillic: false, text: lead }];
}

export function ssml(voice: AzureVoice, text: string, slow: boolean, lang: VoiceLang): string {
  const say = (v: AzureVoice, s: string) =>
    v.hd ? `<voice name="${v.name}">${xml(s.trim())}</voice>` : `<voice name="${v.name}"><prosody rate="${slow ? '-25%' : '-5%'}"${v.pitch ? ` pitch="${v.pitch}"` : ''}>${xml(s.trim())}</prosody></voice>`;
  const body = lang === 'kk' ? byScript(text).map((r) => say(r.cyrillic ? KAZAKH : voice, r.text)).join('') : say(voice, text);
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US">${body}</speak>`;
}

export async function azureRequest(region: string, key: string, body: string): Promise<Response> {
  const send = () =>
    fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
        'User-Agent': 'voice-client',
      },
      body,
      signal: AbortSignal.timeout(20_000),
    });
  try {
    return await send();
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') throw err;
    // The server's name lookup sometimes fails for a moment (EAI_AGAIN): one more try.
    await new Promise((r) => setTimeout(r, 300));
    return send();
  }
}

// Spoken replies via Sarvam Bulbul. The key stays on the server; the browser only receives audio.
import { SarvamAIClient } from 'sarvamai';

// Hinglish is romanised Hindi, which the hi-IN voice reads far better than en-IN.
const LANG_CODE = { en: 'en-IN', hinglish: 'hi-IN', hi: 'hi-IN', mr: 'mr-IN' } as const;
const SPEAKER = { female: 'ritu', male: 'shubh' } as const; // same voice across all four languages
const MAX_CHARS = 300; // replies are one or two short sentences; this bounds the cost of a request

// ponytail: same-origin check only, no per-IP rate limit; add one before exposing this publicly.
function sameOrigin(req: Request) {
  try {
    return new URL(req.headers.get('origin') ?? '').host === req.headers.get('host');
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: 'forbidden' }, { status: 403 });
  const key = (process.env.SARVAM_API_KEY || '').trim();
  if (!key || key === 'placeholder') return Response.json({ error: 'SARVAM_API_KEY is not configured on the server' }, { status: 503 });

  const body = await req.json().catch(() => null);
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  const language_code = LANG_CODE[body?.lang as keyof typeof LANG_CODE];
  if (!text || text.length > MAX_CHARS || !language_code) return Response.json({ error: 'bad request' }, { status: 400 });
  const pace = Math.min(2, Math.max(0.5, Number(body.rate) || 1));

  try {
    const res = await new SarvamAIClient({ apiSubscriptionKey: key }).textToSpeech.convert({
      text,
      language_code,
      model: 'bulbul:v3',
      speaker: body.gender === 'male' ? SPEAKER.male : SPEAKER.female,
      pace,
      output_audio_codec: 'mp3',
      enable_preprocessing: true, // reads numbers (5%, ₹1,500) and English words (ICICI) naturally
    });
    const audio = Buffer.concat(res.audios.map((a) => Buffer.from(a, 'base64')));
    return new Response(audio, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' } });
  } catch (e) {
    console.error('sarvam tts failed:', (e as Error).message);
    return Response.json({ error: 'tts failed' }, { status: 502 });
  }
}

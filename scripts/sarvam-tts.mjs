// First Sarvam call: synthesise one Hinglish reply and save it as a WAV.
// Run: node --env-file=.env scripts/sarvam-tts.mjs
import { writeFileSync } from 'node:fs';
import { SarvamAIClient } from 'sarvamai';

const client = new SarvamAIClient({ apiSubscriptionKey: process.env.SARVAM_API_KEY });
const res = await client.textToSpeech.convert({
  text: 'Amazon Pay ICICI use karo. Amazon pe 5% back milega.',
  language_code: 'hi-IN',
  model: 'bulbul:v3',
  speaker: 'priya',
});
const wav = Buffer.concat(res.audios.map((a) => Buffer.from(a, 'base64')));
writeFileSync('sarvam-test.wav', wav);
console.log(`request ${res.request_id}: saved sarvam-test.wav (${wav.length} bytes)`);

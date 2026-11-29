import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POST } from '../app/api/tts/route.ts';

const req = (body: unknown, origin: string | null = 'http://localhost:3000') =>
  new Request('http://localhost:3000/api/tts', {
    method: 'POST',
    headers: { host: 'localhost:3000', 'content-type': 'application/json', ...(origin ? { origin } : {}) },
    body: JSON.stringify(body),
  });

test('/api/tts guards run before any Sarvam call', async () => {
  const saved = process.env.SARVAM_API_KEY;
  try {
    process.env.SARVAM_API_KEY = 'placeholder';
    assert.equal((await POST(req({ text: 'hi', lang: 'en' }, 'https://evil.example'))).status, 403, 'foreign origin');
    assert.equal((await POST(req({ text: 'hi', lang: 'en' }, null))).status, 403, 'missing origin');
    assert.equal((await POST(req({ text: 'hi', lang: 'en' }))).status, 503, 'placeholder key = not configured');

    process.env.SARVAM_API_KEY = 'sk_test_not_real';
    assert.equal((await POST(req({ text: '', lang: 'en' }))).status, 400, 'empty text');
    assert.equal((await POST(req({ text: 'x'.repeat(301), lang: 'en' }))).status, 400, 'too long');
    assert.equal((await POST(req({ text: 'hi', lang: 'fr' }))).status, 400, 'unsupported language');
  } finally {
    if (saved === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = saved;
  }
});

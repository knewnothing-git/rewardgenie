// Browser voice I/O. Speech-to-text comes from either the Web Speech API (default, zero setup)
// or Wispr Flow via our own /api/wispr WebSocket proxy. Text-to-speech uses speechSynthesis.

export type Provider = 'browser' | 'wispr';

export interface ListenHandlers {
  onPartial: (text: string) => void;
  onFinal: (text: string) => void; // '' when nothing was heard
  onError: (message: string) => void;
  onLevel: (level: number) => void; // 0..1 mic loudness, for the orb
}

export interface ListenOptions {
  lang: string; // BCP-47, e.g. hi-IN
  dictionary: string[]; // card and merchant names, helps Wispr spell them
  hold: boolean; // true while the user holds the button; false = stop on silence
}

export interface ListenSession {
  stop: () => void; // finish and deliver the final transcript
  cancel: () => void; // drop everything
}

type SR = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function speechRecognitionCtor(): (new () => SR) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const browserSTTSupported = () => speechRecognitionCtor() !== null;

export async function requestMic(): Promise<boolean> {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    return true;
  } catch {
    return false;
  }
}

export function listen(provider: Provider, opts: ListenOptions, h: ListenHandlers): ListenSession {
  return provider === 'wispr' ? listenWispr(opts, h) : listenBrowser(opts, h);
}

// ---------------- Web Speech API ----------------

function listenBrowser(opts: ListenOptions, h: ListenHandlers): ListenSession {
  const Ctor = speechRecognitionCtor();
  if (!Ctor) {
    queueMicrotask(() => h.onError('Voice input is not supported in this browser. Try Chrome or Edge, or type instead.'));
    return { stop() {}, cancel() {} };
  }
  const rec = new Ctor();
  rec.lang = opts.lang;
  rec.interimResults = true;
  rec.continuous = opts.hold; // in tap mode the browser ends the session on silence
  rec.maxAlternatives = 1;

  let latest = '';
  let done = false;
  const meter = startMeter(h.onLevel);

  rec.onresult = (e) => {
    latest = Array.from(e.results)
      .map((r) => r[0].transcript)
      .join('')
      .trim();
    h.onPartial(latest);
  };
  rec.onerror = (e) => {
    if (e.error === 'no-speech' || e.error === 'aborted') return; // onend delivers ''
    finish();
    h.onError(e.error === 'not-allowed' ? 'Microphone access is blocked. Allow it in the browser, or type instead.' : `Speech recognition error: ${e.error}`);
  };
  rec.onend = () => {
    if (done) return;
    finish();
    h.onFinal(latest);
  };
  function finish() {
    done = true;
    meter.stop();
  }
  try {
    rec.start();
  } catch (err) {
    finish();
    queueMicrotask(() => h.onError(String(err)));
  }
  return {
    stop: () => !done && rec.stop(),
    cancel: () => {
      if (done) return;
      finish();
      rec.abort();
    },
  };
}

/** Loudness meter on a separate mic stream, purely for the orb animation. Best effort. */
function startMeter(onLevel: (l: number) => void) {
  let stopped = false;
  let raf = 0;
  let cleanup = () => {};
  navigator.mediaDevices
    ?.getUserMedia({ audio: true })
    .then((stream) => {
      if (stopped) return stream.getTracks().forEach((t) => t.stop());
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      const tick = () => {
        analyser.getFloatTimeDomainData(buf);
        onLevel(rmsToLevel(rms(buf)));
        raf = requestAnimationFrame(tick);
      };
      tick();
      cleanup = () => {
        cancelAnimationFrame(raf);
        stream.getTracks().forEach((t) => t.stop());
        ctx.close();
      };
    })
    .catch(() => {});
  return {
    stop() {
      stopped = true;
      cleanup();
      onLevel(0);
    },
  };
}

// ---------------- Wispr Flow (via /api/wispr proxy) ----------------

const TARGET_RATE = 16000; // Wispr expects 16 kHz mono int16 PCM
const PACKET_SECONDS = 0.5; // every packet must be the same length; Wispr suggests ~1 s, 0.5 s keeps latency low
const SILENCE_MS = 1200;
const MAX_MS = 15000;

const WORKLET = `class Tap extends AudioWorkletProcessor{process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true}}registerProcessor('rg-tap',Tap)`;

function listenWispr(opts: ListenOptions, h: ListenHandlers): ListenSession {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/api/wispr`);
  const outbox: string[] = [];
  let authed = false;
  let position = 0;
  let committed = false;
  let finished = false;
  let lastText = '';
  let finalTimer: ReturnType<typeof setTimeout> | undefined;
  let teardownAudio = () => {};
  let commitAudio = () => {}; // set once the mic is running: flushes the last packet

  const send = (obj: unknown) => {
    const s = JSON.stringify(obj);
    if (authed && ws.readyState === WebSocket.OPEN) ws.send(s);
    else outbox.push(s);
  };
  const finish = (fn: () => void) => {
    if (finished) return;
    finished = true;
    clearTimeout(finalTimer);
    teardownAudio();
    h.onLevel(0);
    if (ws.readyState <= WebSocket.OPEN) ws.close();
    fn();
  };

  ws.onopen = () => ws.send(JSON.stringify({ type: 'start', language: [opts.lang.slice(0, 2)], dictionary: opts.dictionary }));
  ws.onerror = () => finish(() => h.onError('Could not reach the Wispr Flow proxy.'));
  ws.onclose = () => finish(() => (lastText ? h.onFinal(lastText) : h.onError('Wispr Flow closed the connection.')));
  ws.onmessage = (ev) => {
    let msg: { status?: string; final?: boolean; body?: { text?: string }; error?: string; message?: unknown };
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (msg.status === 'auth') {
      authed = true;
      outbox.splice(0).forEach((s) => ws.send(s));
    } else if (msg.status === 'text') {
      lastText = (msg.body?.text ?? '').trim();
      if (msg.final) finish(() => h.onFinal(lastText));
      else h.onPartial(lastText);
    } else if (msg.status === 'error' || msg.error) {
      finish(() => h.onError(`Wispr Flow: ${msg.error ?? JSON.stringify(msg.message ?? 'error')}`));
    }
  };

  // Capture audio and cut it into equal 16 kHz packets.
  (async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    let ctx: AudioContext | null = null;
    let node: AudioWorkletNode | null = null;
    let tornDown = false;
    // Assigned before any later step can throw, so a failed setup still releases the mic.
    teardownAudio = () => {
      if (tornDown) return;
      tornDown = true;
      if (node) node.port.onmessage = null;
      stream.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => {});
    };
    if (finished || committed) return teardownAudio();
    ctx = new AudioContext();
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    node = new AudioWorkletNode(ctx, 'rg-tap');
    ctx.createMediaStreamSource(stream).connect(node);
    if (finished || committed) return teardownAudio();

    const packetIn = Math.round(ctx.sampleRate * PACKET_SECONDS);
    let pending: Float32Array[] = [];
    let pendingLen = 0;
    let heardSpeech = false;
    let quietSince = performance.now();
    const started = performance.now();

    const flush = (pad: boolean) => {
      while (pendingLen >= packetIn || (pad && pendingLen > 0)) {
        const chunk = new Float32Array(packetIn); // zero-padded when pad=true
        let off = 0;
        while (off < packetIn && pending.length) {
          const head = pending[0];
          const take = Math.min(head.length, packetIn - off);
          chunk.set(head.subarray(0, take), off);
          off += take;
          if (take === head.length) pending.shift();
          else pending[0] = head.subarray(take);
        }
        pendingLen = Math.max(0, pendingLen - packetIn);
        const pcm = resample(chunk, ctx.sampleRate, TARGET_RATE);
        send({
          type: 'append',
          position: position++,
          audio_packets: {
            packets: [int16Base64(pcm)],
            volumes: [rms(pcm)],
            packet_duration: PACKET_SECONDS,
            audio_encoding: 'wav',
            byte_encoding: 'base64',
          },
        });
      }
    };

    node.port.onmessage = (e: MessageEvent<Float32Array>) => {
      if (committed) return;
      const block = e.data;
      pending.push(block);
      pendingLen += block.length;
      const level = rms(block);
      h.onLevel(rmsToLevel(level));
      const now = performance.now();
      if (level > 0.02) {
        heardSpeech = true;
        quietSince = now;
      }
      flush(false);
      // Tap mode ends on silence; both modes have a hard cap so a lost key-up can't stream forever.
      if ((!opts.hold && heardSpeech && now - quietSince > SILENCE_MS) || now - started > (opts.hold ? 60000 : MAX_MS)) commit();
    };

    commitAudio = () => {
      flush(true);
      teardownAudio();
      h.onLevel(0);
    };
  })().catch((err) => finish(() => h.onError(`Microphone: ${err?.message ?? err}`)));

  function commit() {
    if (committed || finished) return;
    committed = true;
    commitAudio();
    if (position === 0) return finish(() => h.onFinal(''));
    send({ type: 'commit', total_packets: position });
    finalTimer = setTimeout(() => finish(() => (lastText ? h.onFinal(lastText) : h.onError('Wispr Flow took too long to answer.'))), 10000);
  }

  return {
    stop: commit,
    cancel: () => finish(() => {}),
  };
}

function rms(buf: Float32Array) {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / (buf.length || 1));
}

const rmsToLevel = (r: number) => Math.min(1, r * 9);

/** Linear-interpolation resampler; plenty for speech. */
function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const out = new Float32Array(Math.round((input.length * to) / from));
  const ratio = from / to;
  for (let i = 0; i < out.length; i++) {
    const x = i * ratio;
    const i0 = Math.floor(x);
    const i1 = Math.min(i0 + 1, input.length - 1);
    out[i] = input[i0] + (input[i1] - input[i0]) * (x - i0);
  }
  return out;
}

function int16Base64(f: Float32Array): string {
  const pcm = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) {
    const s = Math.max(-1, Math.min(1, f[i]));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// ---------------- Text-to-speech ----------------

let voicesReady: Promise<SpeechSynthesisVoice[]> | null = null;
function loadVoices() {
  voicesReady ??= new Promise((resolve) => {
    const v = speechSynthesis.getVoices();
    if (v.length) return resolve(v);
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 800);
  });
  return voicesReady;
}

function pickVoice(voices: SpeechSynthesisVoice[], tag: string) {
  const norm = (l: string) => l.replace('_', '-').toLowerCase();
  const chain = tag === 'mr-IN' ? ['mr-in', 'hi-in'] : tag === 'en-IN' ? ['en-in', 'en-gb', 'en-us', 'en'] : [norm(tag)];
  for (const want of chain) {
    const matches = voices.filter((v) => norm(v.lang).startsWith(want));
    if (matches.length) return matches.find((v) => /google|natural|neural/i.test(v.name)) ?? matches[0];
  }
  return null;
}

export interface SpeakHandlers {
  onStart?: () => void;
  onEnd?: () => void;
  onWord?: () => void;
}

/** Speak text; resolves the voice by language tag. Returns a cancel function. */
export function speak(text: string, tag: string, rate: number, h: SpeakHandlers = {}): () => void {
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    clearTimeout(fallback);
    h.onEnd?.();
  };
  // Some engines never fire onend; never leave the UI stuck in "speaking". If the guess is early,
  // stop the voice too so a follow-up listen doesn't record our own speech.
  const fallback = setTimeout(() => {
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    end();
  }, 2500 + (text.length * 110) / rate);
  if (typeof speechSynthesis === 'undefined') {
    h.onStart?.();
    return () => {
      ended = true;
      clearTimeout(fallback);
    };
  }
  loadVoices().then((voices) => {
    if (ended) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = tag;
    u.rate = rate;
    const v = pickVoice(voices, tag);
    if (v) u.voice = v;
    u.onstart = () => h.onStart?.();
    u.onboundary = () => h.onWord?.();
    u.onend = end;
    u.onerror = end;
    speechSynthesis.speak(u);
  });
  // Cancelling is silent: it must not trigger the caller's onEnd follow-up (e.g. auto-listen).
  return () => {
    ended = true;
    clearTimeout(fallback);
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  };
}

/**
 * Speak with a Sarvam Bulbul voice through /api/tts. Falls back to browser speech if the server
 * call or playback fails. Returns a silent cancel function, like speak().
 */
export type VoiceGender = 'female' | 'male';

export function speakSarvam(text: string, lang: string, tag: string, rate: number, gender: VoiceGender, h: SpeakHandlers = {}): () => void {
  let cancelled = false;
  let url = '';
  let fallbackCancel: (() => void) | null = null;
  const ctrl = new AbortController();
  const audio = new Audio();
  const done = () => {
    URL.revokeObjectURL(url);
    if (!cancelled) h.onEnd?.();
  };
  const fallback = () => {
    if (!cancelled) fallbackCancel = speak(text, tag, rate, h);
  };
  fetch('/api/tts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, lang, rate, gender }),
    signal: ctrl.signal,
  })
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`tts ${r.status}`))))
    .then((blob) => {
      if (cancelled) return;
      url = URL.createObjectURL(blob);
      audio.src = url;
      audio.onplay = () => h.onStart?.();
      // ponytail: no word boundaries from an audio file; pulse the orb on playback ticks (~4 Hz).
      audio.ontimeupdate = () => h.onWord?.();
      audio.onended = done;
      audio.onerror = done;
      return audio.play().catch(fallback);
    })
    .catch(fallback);
  return () => {
    cancelled = true;
    ctrl.abort();
    audio.pause();
    URL.revokeObjectURL(url);
    fallbackCancel?.();
  };
}

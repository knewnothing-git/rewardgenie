'use client';
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent, type RefObject } from 'react';
import rules from '@/data/cards.json';
import { recommend, formatRate, type Category, type Recommendation, type RulesFile } from '@/lib/recommend';
import {
  LANGS,
  PHRASES,
  SPEECH_TAG,
  VOICE_LANG,
  voiceText,
  SUGGESTIONS,
  categoryTitle,
  detectLanguage,
  headline,
  matchCards,
  parseIntent,
  reason,
  spokenAnswer,
  type Intent,
  type Lang,
} from '@/lib/nlu';
import { listen, requestMic, speak, speakSarvam, type ListenSession, type Provider, type VoiceGender } from '@/lib/voice';
import { CardTile, Icon, Orb, type OrbState, type VoiceFx } from '@/components/ui';

const RULES = rules as unknown as RulesFile;
const CARDS = RULES.cards;
const MERCHANTS = RULES.merchants;
const DICTIONARY = [...CARDS.map((c) => c.short), ...MERCHANTS.map((m) => m.name)];
const STORE_KEY = 'rewardgenie:v1';

type Screen = 'onboarding' | 'home' | 'answer' | 'wallet' | 'settings';

interface Settings {
  lang: Lang;
  rate: number; // speech rate
  provider: Provider;
  voice: 'sarvam' | 'browser'; // reply voice; sarvam is used only when the server has a key
  gender: VoiceGender; // Sarvam speaker: female = Ritu, male = Shubh
  wallet: string[]; // card ids, never card numbers
  onboarded: boolean;
}

const DEFAULTS: Settings = { lang: 'hinglish', rate: 1, provider: 'browser', voice: 'sarvam', gender: 'female', wallet: [], onboarded: false };

interface Answer {
  id: number;
  query: string;
  lang: Lang;
  category: Category;
  merchant: string | null;
  merchantName: string | null;
  amount: number | null;
  rec: Recommendation;
}

interface Pending {
  kind: 'where' | 'store'; // "kahan khareed rahe ho?" or "wrong store?"
  lang: Lang;
  base: Intent;
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function answerParts(a: Answer) {
  const r = a.rec;
  return {
    card: r.card.short,
    rate: formatRate(a.amount ? r.effectiveRate : r.rule.rate),
    category: a.category,
    merchantName: a.merchantName,
    waiver: r.rule.kind === 'waiver',
  };
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [s, setS] = useState<Settings>(DEFAULTS);
  const [screen, setScreen] = useState<Screen>('onboarding');
  const [obStep, setObStep] = useState(0);
  const [phase, setPhase] = useState<OrbState>('idle');
  const [transcript, setTranscript] = useState('');
  const [partial, setPartial] = useState(false);
  const [genie, setGenie] = useState(''); // a question the genie asked, shown above the transcript
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [wispr, setWispr] = useState<boolean | null>(null);
  const [sarvam, setSarvam] = useState<boolean | null>(null);
  const [holding, setHolding] = useState(false);
  const [splash, setSplash] = useState(true);

  const fx = useRef<VoiceFx>({ level: 0, pulse: 0 });

  // Splash on every launch: ~2.4 s, tap to skip, skipped entirely for reduced motion.
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = setTimeout(() => setSplash(false), reduce ? 0 : 2400);
    return () => clearTimeout(t);
  }, []);
  const session = useRef<ListenSession | null>(null);
  const stopSpeaking = useRef<(() => void) | null>(null);
  const pending = useRef<Pending | null>(null);
  // Voice callbacks fire long after the render that created them; they read state from here.
  const latest = useRef({ s, screen, obStep, wispr, sarvam });
  latest.current = { s, screen, obStep, wispr, sarvam };

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null') as Partial<Settings> | null;
      if (saved) {
        const merged = { ...DEFAULTS, ...saved, wallet: (saved.wallet ?? []).filter((id) => CARDS.some((c) => c.id === id)) };
        setS(merged);
        if (merged.onboarded) setScreen('home');
      }
    } catch {
      /* corrupted storage: start fresh */
    }
    setReady(true);
    fetch('/api/config')
      .then((r) => r.json())
      .then((j) => {
        setWispr(Boolean(j.wisprConfigured));
        setSarvam(Boolean(j.sarvamConfigured));
      })
      .catch(() => {
        setWispr(false);
        setSarvam(false);
      });
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(s));
    } catch {
      /* private mode */
    }
  }, [s, ready]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3800);
    return () => clearTimeout(t);
  }, [toast]);

  // Desktop nicety: hold the space bar to talk.
  useEffect(() => {
    const typingTarget = (e: KeyboardEvent) => (e.target as HTMLElement)?.closest('input, textarea, button, [role="button"]');
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || typingTarget(e)) return;
      e.preventDefault();
      setHolding(true);
      startListening(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || typingTarget(e)) return;
      setHolding(false);
      session.current?.stop();
    };
    // A key-up can be lost when focus leaves the window; never keep recording in that case.
    const blur = () => {
      setHolding(false);
      session.current?.stop();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (p: Partial<Settings>) => setS((prev) => ({ ...prev, ...p }));

  function go(next: Screen) {
    pending.current = null; // leaving the screen abandons an unanswered follow-up
    setGenie('');
    setTranscript('');
    setScreen(next);
  }

  /** `phrase` builds the line in a given language, so the Sarvam voice can get its native-script version (VOICE_LANG). */
  function say(phrase: (l: Lang) => string, lang: Lang, after?: () => void, show = true) {
    stopSpeaking.current?.();
    const text = phrase(lang);
    if (show) setGenie(text);
    setPhase('speaking');
    fx.current.pulse = performance.now();
    const { s: cur, sarvam: sarvamOk } = latest.current;
    const handlers = {
      onStart: () => (fx.current.pulse = performance.now()),
      onWord: () => (fx.current.pulse = performance.now()),
      onEnd: () => {
        stopSpeaking.current = null;
        setPhase((p) => (p === 'speaking' ? 'idle' : p));
        after?.();
      },
    };
    stopSpeaking.current =
      cur.voice === 'sarvam' && sarvamOk
        ? speakSarvam(voiceText(phrase(VOICE_LANG[lang]), VOICE_LANG[lang]), VOICE_LANG[lang], SPEECH_TAG[VOICE_LANG[lang]], cur.rate, cur.gender, handlers)
        : speak(text, SPEECH_TAG[lang], cur.rate, handlers);
  }

  function startListening(hold: boolean) {
    if (session.current) return;
    stopSpeaking.current?.();
    stopSpeaking.current = null;
    const { s: cur, wispr: wisprOk } = latest.current;
    const lang = pending.current?.lang ?? cur.lang;
    const provider: Provider = cur.provider === 'wispr' && wisprOk === false ? 'browser' : cur.provider;
    setPhase('listening');
    setTranscript('');
    setPartial(true);
    session.current = listen(
      provider,
      { lang: SPEECH_TAG[lang], dictionary: DICTIONARY, hold },
      {
        onPartial: (t) => setTranscript(t),
        onFinal: (t) => {
          session.current = null;
          fx.current.level = 0;
          setPartial(false);
          if (!t.trim()) {
            pending.current = null; // silence after a follow-up: start fresh next time
            setPhase('idle');
            return;
          }
          setTranscript(t);
          handleUtterance(t);
        },
        onError: (m) => {
          session.current = null;
          pending.current = null;
          fx.current.level = 0;
          setPartial(false);
          setPhase('idle');
          setToast(m);
        },
        onLevel: (l) => (fx.current.level = l),
      },
    );
  }

  const stopListening = () => session.current?.stop();
  const toggleListening = () => (session.current ? stopListening() : startListening(false));

  function submitText(text: string) {
    const t = text.trim();
    if (!t) return;
    session.current?.cancel();
    session.current = null;
    setTranscript(t);
    setPartial(false);
    handleUtterance(t);
  }

  /** Routes what the user said according to where they are. */
  function handleUtterance(text: string) {
    const { s: cur, screen: sc, obStep: step } = latest.current;
    if (sc === 'onboarding' && step === 0) {
      const l = detectLanguage(text, cur.lang);
      update({ lang: l });
      setPhase('idle');
      setToast(`Language set to ${LANGS.find((x) => x.id === l)!.label}`);
      return;
    }
    if (sc === 'onboarding' && step === 1) {
      setPhase('idle');
      setObStep(2);
      return;
    }
    if ((sc === 'onboarding' && step === 2) || sc === 'wallet') {
      const ids = matchCards(text, CARDS);
      const l = detectLanguage(text, cur.lang);
      if (ids.length) {
        update({ wallet: [...new Set([...cur.wallet, ...ids])] });
        say((x) => PHRASES.cardsAdded[x], l, undefined, false);
      } else {
        say((x) => PHRASES.noCardsHeard[x], l, undefined, false);
        setToast(PHRASES.noCardsHeard[l]);
      }
      return;
    }
    ask(text);
  }

  function ask(text: string) {
    const cur = latest.current.s;
    const p = pending.current;
    const detected = detectLanguage(text, p?.lang ?? cur.lang);
    // A bare store name ("DMart") carries no language signal; keep the conversation's language.
    const lang = p && detected === 'en' && text.trim().split(/\s+/).length <= 3 ? p.lang : detected;
    setGenie('');

    if (cur.wallet.length === 0) {
      pending.current = null;
      say((x) => PHRASES.emptyWallet[x], lang, () => go('wallet'));
      return;
    }

    const intent = parseIntent(text, MERCHANTS);
    let q: Intent;
    if (p) {
      pending.current = null;
      q = {
        category: intent.category ?? (p.kind === 'store' ? p.base.category : null) ?? 'other',
        merchant: intent.merchant,
        amount: intent.amount ?? p.base.amount,
      };
    } else if (!intent.category) {
      // One follow-up question, then listen for the answer hands-free.
      pending.current = { kind: 'where', lang, base: intent };
      setScreen('home');
      say((x) => PHRASES.whereShopping[x], lang, () => startListening(false));
      return;
    } else {
      q = intent;
    }

    setPhase('thinking');
    const category = q.category as Category;
    const rec = recommend(CARDS, cur.wallet, { category, merchant: q.merchant, amount: q.amount })!;
    const a: Answer = {
      id: Date.now(),
      query: text,
      lang,
      category,
      merchant: q.merchant,
      merchantName: q.merchant ? (MERCHANTS.find((m) => m.id === q.merchant)?.name ?? null) : null,
      amount: q.amount,
      rec,
    };
    // A short beat of "thinking" swirl reads better than an instant jump.
    setTimeout(() => {
      if (session.current) return; // the user started talking again; that newer question wins
      setAnswer(a);
      setTranscript('');
      setScreen('answer');
      say((x) => spokenAnswer(x, answerParts(a)), lang, undefined, false);
    }, 450);
  }

  function followUp() {
    if (!answer) return;
    pending.current = {
      kind: 'store',
      lang: answer.lang,
      base: { category: answer.category, merchant: answer.merchant, amount: answer.amount },
    };
    setTranscript('');
    setScreen('home');
    say((x) => PHRASES.whichStore[x], answer.lang, () => startListening(false));
  }

  function toggleCard(id: string) {
    update({ wallet: s.wallet.includes(id) ? s.wallet.filter((w) => w !== id) : [...s.wallet, id] });
  }

  if (!ready) return <main className="app" />;

  const listening = phase === 'listening';
  const statusText = {
    idle: 'Tap the orb or hold the bar to talk',
    listening: 'Listening',
    thinking: 'Finding your best card',
    speaking: 'Speaking',
  }[phase];

  const walletGrid = (
    <div className="grid">
      {CARDS.map((c, i) => (
        <CardTile key={c.id} card={c} index={i} on={s.wallet.includes(c.id)} onClick={() => toggleCard(c.id)} />
      ))}
    </div>
  );

  return (
    <main className="app">
      {splash && (
        <div className="splash" onClick={() => setSplash(false)} role="presentation">
          <Orb state="idle" fx={fx} size={132} />
          <div className="splash-name">
            <i />
            RewardGenie
          </div>
          <p className="splash-tag">
            Pay with the right card. <span className="grad-text">Just ask.</span>
          </p>
          <p className="splash-langs">English · Hinglish · हिन्दी · मराठी</p>
        </div>
      )}
      {toast && (
        <div className="toast glass" role="status">
          {toast}
        </div>
      )}

      {screen === 'onboarding' && (
        <div className="screen" key={`ob${obStep}`}>
          <div className="topbar">
            <div className="dots" aria-label={`Step ${obStep + 1} of 3`}>
              {[0, 1, 2].map((i) => (
                <i key={i} className={i === obStep ? 'on' : ''} />
              ))}
            </div>
            {obStep > 0 && (
              <button className="btn ghost" onClick={() => setObStep(obStep - 1)}>
                Back
              </button>
            )}
          </div>

          {obStep === 0 && (
            <div className="ob">
              <div className="ob-hero">
                <Orb state={phase} fx={fx} size={150} />
              </div>
              <h1>
                Pay with the right card. <span className="grad-text">Just ask.</span>
              </h1>
              <p className="lede">Say what you are buying. RewardGenie picks the card in your wallet that earns the most, and tells you why.</p>
              <div className="eyebrow" style={{ marginBottom: 10 }}>
                Choose your language
              </div>
              <div className="lang-grid">
                {LANGS.map((l, i) => (
                  <button key={l.id} className="lang" style={{ '--i': i } as CSSProperties} aria-pressed={s.lang === l.id} onClick={() => update({ lang: l.id })}>
                    <b>{l.native}</b>
                    <small>{l.label}</small>
                  </button>
                ))}
              </div>
              <div className="ob-foot">
                <button className="btn block" onClick={() => setObStep(1)}>
                  Continue
                </button>
              </div>
            </div>
          )}

          {obStep === 1 && (
            <div className="ob">
              <div className="ob-hero">
                <Orb state={phase === 'idle' ? 'listening' : phase} fx={fx} size={150} />
              </div>
              <h1>
                Talk, <span className="grad-text">don&apos;t type.</span>
              </h1>
              <p className="lede">
                RewardGenie only listens while you hold the bar or tap the orb. Ask in Hindi, Marathi, Hinglish or English, and it answers in the language you used.
              </p>
              <div className="ob-foot">
                <button
                  className="btn block"
                  onClick={async () => {
                    const ok = await requestMic();
                    if (!ok) setToast('Microphone blocked. You can still type your questions.');
                    setObStep(2);
                  }}
                >
                  Allow microphone
                </button>
                <button className="btn ghost" onClick={() => setObStep(2)}>
                  Not now, I&apos;ll type
                </button>
              </div>
            </div>
          )}

          {obStep === 2 && (
            <div className="ob">
              <h2 className="page-title">Which cards do you carry?</h2>
              <p className="page-sub">Tap them, or hold the bar and say their names. We only need the card name, never the number.</p>
              {walletGrid}
              <div className="ob-foot">
                <button
                  className="btn block"
                  disabled={s.wallet.length === 0}
                  onClick={() => {
                    update({ onboarded: true });
                    go('home');
                  }}
                >
                  {s.wallet.length ? `Continue with ${s.wallet.length} card${s.wallet.length > 1 ? 's' : ''}` : 'Pick at least one card'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {screen === 'home' && (
        <div className="screen" key="home">
          <div className="topbar">
            <button className="icon-btn" onClick={() => go('wallet')} aria-label="My wallet">
              <Icon name="wallet" />
              {s.wallet.length > 0 && <span className="badge">{s.wallet.length}</span>}
            </button>
            <div className="wordmark">
              <i />
              RewardGenie
            </div>
            <button className="icon-btn" onClick={() => go('settings')} aria-label="Settings">
              <Icon name="settings" />
            </button>
          </div>
          <h1 className="greeting">
            {PHRASES.greeting[s.lang]}
            <span>{PHRASES.ask[s.lang]}</span>
          </h1>
          <div className="stage">
            <Orb state={phase} fx={fx} size={176} onClick={toggleListening} label={listening ? 'Stop listening' : 'Tap to talk'} />
            <div className={`status ${phase === 'idle' ? '' : 'live'}`}>{statusText}</div>
            <p className="transcript" aria-live="polite">
              {/* Conversation order: while the genie speaks its question it comes after what you said. */}
              {genie && phase !== 'speaking' && <span className="genie">{genie}</span>}
              {transcript && <span className={partial ? 'partial' : ''}>{transcript}</span>}
              {listening && <span className="caret" />}
              {genie && phase === 'speaking' && (
                <span className="genie" style={{ marginTop: 10, marginBottom: 0 }}>
                  {genie}
                </span>
              )}
            </p>
          </div>
          <div className="chips">
            {SUGGESTIONS[s.lang].map((q, i) => (
              <button key={q} className="chip" style={{ '--i': i } as CSSProperties} onClick={() => submitText(q)}>
                {q}
              </button>
            ))}
          </div>
        </div>
      )}

      {screen === 'answer' && answer && (
        <AnswerView key={answer.id} a={answer} phase={phase} fx={fx} onBack={() => go('home')} onFollowUp={followUp} />
      )}

      {screen === 'wallet' && (
        <div className="screen" key="wallet">
          <div className="topbar">
            <button className="icon-btn" onClick={() => go('home')} aria-label="Back">
              <Icon name="back" />
            </button>
            <span className="eyebrow">{s.wallet.length} selected</span>
          </div>
          <h2 className="page-title">My wallet</h2>
          <p className="page-sub">Tap the cards you carry, or hold the bar and say their names. We never ask for card numbers.</p>
          {walletGrid}
        </div>
      )}

      {screen === 'settings' && (
        <div className="screen" key="settings">
          <div className="topbar">
            <button className="icon-btn" onClick={() => go('home')} aria-label="Back">
              <Icon name="back" />
            </button>
          </div>
          <h2 className="page-title">Settings</h2>
          <p className="page-sub">Saved on this device only.</p>

          <section className="group glass" style={{ '--i': 0 } as CSSProperties}>
            <h3>Language</h3>
            <div className="seg">
              {LANGS.map((l) => (
                <button key={l.id} aria-pressed={s.lang === l.id} onClick={() => update({ lang: l.id })}>
                  {l.native}
                </button>
              ))}
            </div>
            <p className="fineprint" style={{ padding: '0 2px 10px' }}>
              Sets the default and the speech recognizer. Replies always follow the language you actually speak.
            </p>
          </section>

          <section className="group glass" style={{ '--i': 1 } as CSSProperties}>
            <h3>Voice speed</h3>
            <div className="row" style={{ borderTop: 0, paddingTop: 0 }}>
              <input
                type="range"
                min={0.7}
                max={1.4}
                step={0.1}
                value={s.rate}
                aria-label="Voice speed"
                onChange={(e) => update({ rate: Number(e.target.value) })}
              />
              <span style={{ minWidth: 40, textAlign: 'right' }}>{s.rate.toFixed(1)}×</span>
            </div>
            <div className="row">
              <span>Hear a sample</span>
              <button className="pill-btn" style={{ padding: '8px 14px' }} onClick={() => say((x) => PHRASES.whereShopping[x], s.lang, undefined, false)}>
                Play
              </button>
            </div>
          </section>

          <section className="group glass" style={{ '--i': 2 } as CSSProperties}>
            <h3>Speech-to-text</h3>
            <button className="provider" aria-pressed={s.provider === 'browser'} onClick={() => update({ provider: 'browser' })}>
              <span className="radio" />
              <span>
                <b>Browser speech</b>
                <small>Free, no setup. Uses the Web Speech API in Chrome, Edge or Safari.</small>
              </span>
            </button>
            <button className="provider" aria-pressed={s.provider === 'wispr'} disabled={wispr === false} onClick={() => update({ provider: 'wispr' })}>
              <span className="radio" />
              <span>
                <b>Wispr Flow</b>
                <small>Streams your voice through this app&apos;s server to the Wispr Flow Voice Interface API, with live partial transcripts.</small>
                <span className={`tag ${wispr ? '' : 'off'}`}>
                  {wispr === null ? 'Checking server' : wispr ? 'Server key configured' : 'Set WISPR_API_KEY on the server to enable'}
                </span>
              </span>
            </button>
          </section>

          <section className="group glass" style={{ '--i': 3 } as CSSProperties}>
            <h3>Reply voice</h3>
            <button className="provider" aria-pressed={s.voice === 'sarvam' && sarvam !== false} disabled={sarvam === false} onClick={() => update({ voice: 'sarvam' })}>
              <span className="radio" />
              <span>
                <b>Sarvam Bulbul</b>
                <small>Natural Indian voices for English, Hindi, Hinglish and Marathi, generated on this app&apos;s server.</small>
                <span className={`tag ${sarvam ? '' : 'off'}`}>
                  {sarvam === null ? 'Checking server' : sarvam ? 'Server key configured' : 'Set SARVAM_API_KEY on the server to enable'}
                </span>
              </span>
            </button>
            {s.voice === 'sarvam' && sarvam !== false && (
              <div className="seg" role="group" aria-label="Sarvam voice" style={{ margin: '4px 0 10px', gridTemplateColumns: '1fr 1fr' }}>
                <button aria-pressed={s.gender === 'female'} onClick={() => update({ gender: 'female' })}>
                  Female · Ritu
                </button>
                <button aria-pressed={s.gender === 'male'} onClick={() => update({ gender: 'male' })}>
                  Male · Shubh
                </button>
              </div>
            )}
            <button className="provider" aria-pressed={s.voice === 'browser' || sarvam === false} onClick={() => update({ voice: 'browser' })}>
              <span className="radio" />
              <span>
                <b>Browser voice</b>
                <small>Free, offline-capable. Uses your device&apos;s installed voices; Marathi falls back to Hindi.</small>
              </span>
            </button>
          </section>

          <section className="group glass" style={{ '--i': 4 } as CSSProperties}>
            <h3>Cards</h3>
            <button className="row row-btn" style={{ borderTop: 0 }} onClick={() => go('wallet')}>
              <span>
                Manage cards
                <small>{s.wallet.length} in your wallet</small>
              </span>
              <span style={{ display: 'flex', gap: 4 }}>
                {s.wallet.slice(0, 3).map((id) => {
                  const c = CARDS.find((x) => x.id === id)!;
                  return <CardTile key={id} card={c} size="micro" />;
                })}
              </span>
            </button>
            <button
              className="row row-btn"
              onClick={() => {
                setObStep(0);
                go('onboarding');
              }}
            >
              <span>
                Replay onboarding
                <small>Pick a language and cards again</small>
              </span>
            </button>
          </section>

          <p className="fineprint">
            Reward rates come from data/cards.json, compiled from public issuer pages. Each answer shows when its rule was last verified, or marks it as
            indicative if it hasn&apos;t been re-checked. Always check your issuer&apos;s current terms before relying on a rate.
          </p>
        </div>
      )}

      <Dock
        phase={phase}
        fx={fx}
        transcript={transcript}
        holding={holding}
        onHoldStart={() => {
          setHolding(true);
          startListening(true);
        }}
        onHoldEnd={() => {
          setHolding(false);
          stopListening();
        }}
        onTapWhileListening={stopListening}
        onSubmit={submitText}
      />
    </main>
  );
}

function AnswerView({
  a,
  phase,
  fx,
  onBack,
  onFollowUp,
}: {
  a: Answer;
  phase: OrbState;
  fx: RefObject<VoiceFx>;
  onBack: () => void;
  onFollowUp: () => void;
}) {
  const { rec } = a;
  const parts = answerParts(a);
  const runner = rec.ranked.find((r) => r.card.id !== rec.card.id);
  const capped = a.amount != null && rec.effectiveRate < rec.rule.rate;
  return (
    <div className="screen answer">
      <div className="topbar">
        <button className="icon-btn" onClick={onBack} aria-label="Back to home">
          <Icon name="back" />
        </button>
        <div className="query-pill glass">
          <span>&ldquo;{a.query}&rdquo;</span>
        </div>
      </div>

      <div className="answer-head">
        <div className="eyebrow">Best card for {a.merchantName ?? categoryTitle(a.category).toLowerCase()}</div>
        <h1 className="headline" aria-label={headline(a.lang, rec.card.short)}>
          {headline(a.lang, rec.card.short)
            .split(' ')
            .map((w, i) => (
              <span key={i} className="w" style={{ '--i': i } as CSSProperties} aria-hidden>
                {w}&nbsp;
              </span>
            ))}
        </h1>
        <p className="reason">
          <span className="grad-text">{reason(a.lang, parts)}</span>
        </p>
      </div>

      <section className="detail" aria-label="Why this card">
        <div className="detail-top">
          <CardTile card={rec.card} size="mini" />
          <div className="meta">
            <b>{rec.card.name}</b>
            <small>{rec.card.issuer}</small>
          </div>
          <div className="rate">
            <strong>{parts.rate}</strong>
            <small>{parts.waiver ? 'saving' : 'reward rate'}</small>
          </div>
        </div>
        <ul className="facts">
          <li>
            <span className="k">Why</span>
            <span className="v">{rec.rule.note}</span>
          </li>
          {a.amount != null && rec.reward != null && (
            <li>
              <span className="k">On {inr(a.amount)}</span>
              <span className="v">
                About {inr(rec.reward)} back{capped ? ` (the monthly cap brings it to ${formatRate(rec.effectiveRate)})` : ''}
              </span>
            </li>
          )}
          <li>
            <span className="k">Monthly cap</span>
            <span className="v">{rec.rule.cap != null ? `${inr(rec.rule.cap)} of rewards a month` : 'No cap'}</span>
          </li>
          {rec.card.indicative ? (
            <li>
              <span className="k">Rates</span>
              <span className="v indicative">
                <Icon name="info" />
                <span>
                  Indicative rates, check with your bank ·{' '}
                  <a href={rec.card.source} target="_blank" rel="noreferrer">
                    Issuer terms
                  </a>
                </span>
              </span>
            </li>
          ) : (
            <li>
              <span className="k">Last verified</span>
              <span className="v verified">
                <Icon name="verified" />
                <span>
                  {fmtDate(rec.card.last_verified)} ·{' '}
                  <a href={rec.card.source} target="_blank" rel="noreferrer">
                    Issuer terms
                  </a>
                </span>
              </span>
            </li>
          )}
        </ul>
      </section>

      {runner && (
        <div className="runner glass">
          <CardTile card={runner.card} size="micro" />
          <span>
            Next best: {runner.card.short} <span className="muted">· {formatRate(a.amount ? runner.effectiveRate : runner.rule.rate)}</span>
          </span>
        </div>
      )}

      <div className="follow">
        <button className="pill-btn" onClick={onFollowUp}>
          <Orb state={phase === 'speaking' ? 'speaking' : 'idle'} fx={fx} size={30} />
          Follow up <span className="muted">Wrong store?</span>
        </button>
      </div>
    </div>
  );
}

/** "Tap to type, hold to speak". A short press opens the keyboard; a long press records until release. */
function Dock({
  phase,
  fx,
  transcript,
  holding,
  onHoldStart,
  onHoldEnd,
  onTapWhileListening,
  onSubmit,
}: {
  phase: OrbState;
  fx: RefObject<VoiceFx>;
  transcript: string;
  holding: boolean;
  onHoldStart: () => void;
  onHoldEnd: () => void;
  onTapWhileListening: () => void;
  onSubmit: (t: string) => void;
}) {
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const held = useRef(false);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    held.current = false;
    timer.current = setTimeout(() => {
      held.current = true;
      navigator.vibrate?.(12);
      onHoldStart();
    }, 230);
  };
  const up = () => {
    clearTimeout(timer.current);
    if (held.current) {
      held.current = false;
      onHoldEnd();
    } else if (phase === 'listening') {
      onTapWhileListening();
    } else {
      setTyping(true);
    }
  };
  const cancel = () => {
    clearTimeout(timer.current);
    if (held.current) {
      held.current = false;
      onHoldEnd();
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(text);
    setText('');
    setTyping(false);
  };

  if (typing) {
    return (
      <div className="dock">
        <form className="inputbar" data-active="true" onSubmit={submit}>
          <Orb state={phase} fx={fx} size={40} />
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setTyping(false)}
            onBlur={() => !text && setTyping(false)}
            placeholder="Petrol, Swiggy, Amazon pe 2000…"
            aria-label="Type your question"
            enterKeyHint="send"
          />
          <button className="kbd send" type="submit" aria-label="Send" onMouseDown={(e) => e.preventDefault()}>
            <Icon name="send" />
          </button>
        </form>
      </div>
    );
  }

  const live = phase === 'listening';
  const label = live
    ? transcript || (holding ? 'Listening… release to send' : 'Listening…')
    : phase === 'thinking'
      ? 'Finding your best card…'
      : phase === 'speaking'
        ? 'Speaking…'
        : 'Tap to type, hold to speak';

  return (
    <div className="dock">
      <div
        className="inputbar"
        role="button"
        tabIndex={0}
        aria-label="Tap to type, hold to speak"
        data-active={live}
        onPointerDown={down}
        onPointerUp={up}
        onPointerCancel={cancel}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setTyping(true);
          }
        }}
      >
        <Orb state={phase} fx={fx} size={40} />
        <span className={`label ${live ? 'live' : ''}`}>{label}</span>
        <span className="kbd" aria-hidden>
          <Icon name="keyboard" />
        </span>
      </div>
    </div>
  );
}

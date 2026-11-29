# RewardGenie

**Ask out loud which credit card to use. Get the answer in under three seconds, in the language you asked in.**

RewardGenie is a voice-first web app for Indian credit cardholders. You tell it which cards you carry (names only, never numbers). Then, at the checkout counter, you ask "kaunsa card use karoon?" and it answers by voice:

> **"Amazon Pay ICICI use karo. Amazon pe 5% back milega."**

It shows the best card in your wallet, the reward rate, one short reason, the monthly cap and the date the rule was last verified. If it can't tell where you're shopping, it asks one follow-up ("Kahan khareed rahe ho?"). If you picked the wrong store, tap **Follow up · Wrong store?** and say the right one.

Built for the Scaler x Wispr Flow HackOS hackathon.

## Screens

Wallet for these shots: Swiggy HDFC, Flipkart Axis, HDFC Regalia Gold, Amazon Pay ICICI, Tata Neu Infinity.

| Launch | Pick a language | Your cards | Ask |
|---|---|---|---|
| <img src="docs/screens/01-splash.png" width="200" alt="Splash screen"> | <img src="docs/screens/02-welcome.png" width="200" alt="Welcome and language choice"> | <img src="docs/screens/04-wallet.png" width="200" alt="Wallet card picker"> | <img src="docs/screens/05-home.png" width="200" alt="Home with the voice orb"> |

| Hinglish: flight on MakeMyTrip | Marathi: Swiggy | Marathi: Myntra | Hindi: BigBasket (indicative rate) |
|---|---|---|---|
| <img src="docs/screens/06-answer-hinglish-regalia.png" width="200" alt="HDFC Regalia, 6.25% on MakeMyTrip"> | <img src="docs/screens/07-answer-marathi-swiggy.png" width="200" alt="Swiggy HDFC, 10% on Swiggy"> | <img src="docs/screens/08-answer-marathi-myntra.png" width="200" alt="Flipkart Axis, 7.5% on Myntra"> | <img src="docs/screens/09-answer-hindi-bigbasket-indicative.png" width="200" alt="Tata Neu Infinity, 5% on BigBasket, indicative"> |

| Microphone | Settings | Reply voice: Ritu or Shubh |
|---|---|---|
| <img src="docs/screens/03-microphone.png" width="200" alt="Microphone permission step"> | <img src="docs/screens/10-settings.png" width="200" alt="Settings: language, voice speed, speech-to-text"> | <img src="docs/screens/11-settings-voice.png" width="200" alt="Settings: reply voice, female Ritu or male Shubh"> |

## Run it (one command)

```bash
docker compose up
```

Open <http://localhost:3000>. That's it: no API keys, no env file, no database. Voice works out of the box using the browser's built-in speech APIs (use Chrome or Edge for the best results).

Without Docker (Node 22.18+):

```bash
npm install
npm run build && npm start      # production, http://localhost:3000
# or: npm run dev               # development with hot reload
npm test                        # 28 unit tests, no extra tooling
```

### Optional: Wispr Flow speech-to-text

```bash
cp .env.example .env            # then put your real key in WISPR_API_KEY
docker compose up --build
```

Then open **Settings → Speech-to-text → Wispr Flow**. The option stays disabled until the server reports that a key is configured. The key is read only by the Node server (`process.env.WISPR_API_KEY`) and is never sent to the browser.

### Optional: Sarvam reply voices

Put a [Sarvam AI](https://dashboard.sarvam.ai) key in `.env` as `SARVAM_API_KEY` and restart. Replies are then spoken with a Sarvam Bulbul v3 voice (natural en-IN, hi-IN and mr-IN; Hinglish uses the hi-IN voice). It switches on by default once the server reports a key, and you can switch back under **Settings → Reply voice**, where you also pick **Female (Ritu)** or **Male (Shubh)**; each is the same voice in all four languages. Hindi and Marathi replies keep everyday English words on screen ("Swiggy वर 10% cashback मिळेल"). Sarvam's Indic voices mispronounce Latin script, so the line they speak is written fully in Devanagari: English words, card and store names, and "%" are transliterated ("स्विगी वर 10 टक्के कॅशबॅक मिळेल"). Hinglish is voiced the same way from its Hindi form. If a Sarvam call fails, that reply falls back to the browser voice.

To check the key on its own: `node --env-file=.env scripts/sarvam-tts.mjs` writes `sarvam-test.wav`.

## The journey

1. **Onboarding:** pick English, Hinglish, हिन्दी or मराठी; allow the microphone (or skip and type); tap the cards you hold, or hold the bar and say "mere paas Regalia aur SBI Cashback hai".
2. **Home:** greeting, the glass orb and a live transcript. Tap the orb to talk (it stops when you go quiet), or **hold the bottom bar** to talk and release to send. A short tap on the bar opens the keyboard. On desktop you can also hold the space bar.
3. **Answer:** big headline ("Use HDFC Regalia"), a frosted card with rate, reason, cap, last-verified date and issuer link, the runner-up card, and the **Follow up** pill.
4. **My wallet** and **Settings** (language, voice speed, speech-to-text provider, manage cards) share the same bottom bar.

The orb has four states: it **breathes** when idle, **swirls and pulses with your voice level** while listening, **spins fast** while thinking, and **glows in time with the words** while speaking.

The reply language is detected from what you actually said, so a Marathi question gets a Marathi answer even if your default is English. Detection uses the script (Devanagari or Latin) plus marker words for Hindi, Marathi and Hinglish.

## Architecture

```
 Browser (Next.js client, all state in localStorage)
 ┌─────────────────────────────────────────────────────────────────────┐
 │  app/page.tsx  ── screens, dialog flow, hold-to-talk bar            │
 │      │                                                              │
 │      ├── lib/voice.ts ── STT ─┬─ Web Speech API (default, mock mode)│
 │      │                       └─ Wispr: mic → AudioWorklet →         │
 │      │                            16 kHz int16 PCM packets ──┐      │
 │      │                   TTS ─┬─ speechSynthesis (default)  │      │
 │      │                        └─ Sarvam: POST /api/tts → mp3│      │
 │      ├── lib/nlu.ts ─── detect language, parse merchant /    │      │
 │      │                   category / amount, phrase reply     │      │
 │      ├── lib/recommend.ts ─ pick best wallet card, apply caps│      │
 │      │        ▲                                              │      │
 │      │   data/cards.json (12 cards, 21 merchants)            │      │
 │      └── components/ui.tsx ── Orb, CardTile, icons           │      │
 └──────────────────────────────────────────────────────────────┼──────┘
                                                  WebSocket     │
                                              ws://host/api/wispr
 Node server (server.mjs, one process)                          │
 ┌──────────────────────────────────────────────────────────────▼──────┐
 │  Next.js handler  /api/config → {wisprConfigured, sarvamConfigured} │
 │  /api/tts: same-origin, ≤300 chars → Sarvam Bulbul (SARVAM_API_KEY) │
 │  WebSocket proxy: accepts only start/append/commit, adds            │
 │  WISPR_API_KEY server-side, relays partial + final transcripts      │
 └──────────────────────────────────────────────────────────────┬──────┘
                                                                │ wss
                       Wispr Flow Voice Interface API  ◄────────┘
                       platform-api.wisprflow.ai/api/v1/dash/ws
```

Recommendation runs entirely in the browser, so an answer appears about 0.5 s after you finish speaking: recognition time plus a deliberate 450 ms "thinking" beat for the orb.

### Card rules

`data/cards.json` is the single, human-readable rules file:

- `cards[]`: 12 cards (HDFC Regalia Gold, SBI Cashback, Amazon Pay ICICI, Flipkart Axis, HDFC Millennia, Axis Ace, IDFC FIRST Wealth, ICICI Coral, Kotak League Platinum, Standard Chartered Manhattan, Tata Neu Infinity HDFC, Swiggy HDFC). Each has a rate for every category (`fuel`, `groceries`, `dining`, `online`, `travel`, `other`), optional merchant overrides, a monthly `cap` in rupees, `last_verified`, an issuer `source` URL and spoken-name `aliases` in Latin and Devanagari.
- `merchants[]`: 21 merchants mapped to a category, with aliases (Amazon, Swiggy, DMart, Indian Oil and so on).

`recommend()` picks the merchant rule if one exists, otherwise the category rule. When you say an amount ("Amazon pe 2000 ka"), it applies the cap: spend past the cap earns the card's base rate. Ties go to the uncapped card, then to wallet order.

> **Verification status.** HDFC Regalia Gold was updated to HDFC's current terms on 2026-11-29 (5 points per ₹200, 5X on Myntra, Nykaa, Reliance Digital and SmartBuy flights, 50,000 points per statement cycle; rates assume 1 point = ₹0.50). Cards marked `"indicative": true` (IDFC FIRST Wealth, ICICI Coral, Kotak League, SC Manhattan, Tata Neu Infinity) show **"Indicative rates, check with your bank"** in the app instead of a verified date. The rest were compiled from public issuer pages on their `last_verified` date. Issuers change reward structures often: when you re-check a card, update its entry and date, and remove `indicative`.

### Tests

`npm test` uses Node's built-in test runner on TypeScript with no extra dependencies:

- `tests/recommend.test.ts`: rules-file integrity, merchant vs category rules, cap maths, tie-breaking, fuel waivers, empty wallets.
- `tests/nlu.test.ts`: language detection across all four languages, merchant/category/amount parsing (including Devanagari digits and "2 hazaar"), spoken card-name matching, and an end-to-end Hinglish question → recommendation → spoken reply.

The Docker build runs the tests too, so a failing test fails the image build.

## Project layout

```
app/
  page.tsx            screens + conversation flow
  layout.tsx          fonts, backdrop
  globals.css         design tokens, glass, orb, motion
  api/config/route.ts reports which server keys are configured
  api/tts/route.ts    Sarvam text-to-speech proxy (key stays server-side)
scripts/sarvam-tts.mjs one-off check that the Sarvam key works
components/ui.tsx     Orb, CardTile, Icon
lib/recommend.ts      recommendation engine (pure)
lib/nlu.ts            language detection, intent parsing, replies (pure)
lib/voice.ts          Web Speech, Wispr streaming client, TTS
data/cards.json       card and merchant rules
server.mjs            Next.js + Wispr WebSocket proxy
tests/                node:test suites
Dockerfile, docker-compose.yml
```

## Third-party services and dependencies

| Dependency | Used for | Cost | Availability notes |
| --- | --- | --- | --- |
| **Browser Web Speech API** (`SpeechRecognition`) | Default speech-to-text (mock mode) | Free | Chrome, Edge and Safari. Not available in Firefox (the app falls back to typing). Chrome sends audio to Google's speech service, so it needs internet. `hi-IN` and `en-IN` are well supported; `mr-IN` recognition quality varies by browser. |
| **Browser SpeechSynthesis** | Spoken replies | Free | Voices come from the OS/browser. Most desktops have `en-IN` and `hi-IN`; if no Marathi voice is installed, Marathi replies use the Hindi voice, which reads Devanagari correctly. |
| **Wispr Flow Voice Interface API** | Optional speech-to-text with live partials | Paid API with usage-based pricing; see [platform.wisprflow.ai](https://platform.wisprflow.ai) for current pricing and credits | Requires an API key from the Wispr developer platform. Docs: [api-docs.wisprflow.ai](https://api-docs.wisprflow.ai/websocket_api). The app uses the API-key WebSocket endpoint through its own server proxy, so the key never reaches the browser. Partial-result frequency is controlled by Wispr. |
| **Sarvam AI Text-to-Speech** (Bulbul v3) | Optional natural reply voices | Paid, usage-based with free starter credits; see [sarvam.ai/api-pricing](https://www.sarvam.ai/api-pricing) | Requires a key from [dashboard.sarvam.ai](https://dashboard.sarvam.ai). Called only from `/api/tts` on the server. Adds a network round trip (about 1–1.5 s) before each reply is heard. |
| Google Fonts (Plus Jakarta Sans, Noto Sans Devanagari) | Typography | Free | Loaded from fonts.googleapis.com; falls back to system fonts offline. |
| npm: `next`, `react`, `react-dom`, `ws`, `sarvamai` | App framework, WebSocket proxy, Sarvam SDK | Free (MIT) | `sarvamai` is only used server-side. |

## Privacy

- Your wallet is a list of card **names** in your browser's localStorage. There are no accounts, no card numbers and no server-side storage.
- The microphone is only open while the orb is listening.
- In Wispr mode, audio passes through this app's server to Wispr Flow and is not stored by RewardGenie.
- With Sarvam voices on, the reply text (never your audio or wallet) is sent from this app's server to Sarvam to be spoken.

## Known limits

- Language and intent detection are rule-based (word lists), which makes them fast and predictable but not exhaustive. Add words to `lib/nlu.ts` and aliases to `data/cards.json`.
- Monthly caps assume the month has just started. The app doesn't track what you've already earned.
- AudioWorklet (Wispr mode) and the microphone need a secure context: `localhost` or HTTPS.

## License

[MIT](LICENSE)

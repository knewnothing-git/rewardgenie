// Tiny rule-based language understanding: detects the reply language, pulls the merchant /
// category / amount out of an utterance, and phrases replies. Type-only imports keep this
// file loadable by `node --test` without a bundler.
import type { Card, Category, Merchant } from './recommend';

export type Lang = 'en' | 'hinglish' | 'hi' | 'mr';

export const LANGS: { id: Lang; label: string; native: string }[] = [
  { id: 'en', label: 'English', native: 'English' },
  { id: 'hinglish', label: 'Hinglish', native: 'Hinglish' },
  { id: 'hi', label: 'Hindi', native: 'हिन्दी' },
  { id: 'mr', label: 'Marathi', native: 'मराठी' },
];

/** BCP-47 tags for speech recognition and synthesis. Hinglish is spoken and written in Latin script, so en-IN. */
export const SPEECH_TAG: Record<Lang, string> = { en: 'en-IN', hinglish: 'en-IN', hi: 'hi-IN', mr: 'mr-IN' };

const DEVANAGARI = /[ऀ-ॿ]/;
const MR_MARKERS = ['आहे', 'आहेत', 'कोणतं', 'कोणते', 'कोणता', 'कोणत्या', 'वापरू', 'करू', 'मी ', 'माझ्या', 'कुठे', 'घेतोय', 'घेते', 'करताय', 'साठी', 'मला', 'खरेदी करत', 'भरायचं', 'भरायचे', 'जेवण', 'किराणा', 'नाही', 'काय', 'मागवतोय', 'वर ', 'मध्ये', 'करतोय'];
const HI_MARKERS = ['है', 'हैं', 'कौन', 'कौनसा', 'करूँ', 'करूं', 'मैं', 'मेरे', 'मुझे', 'कहाँ', 'कहां', 'रहा', 'रही', 'के लिए', 'में', 'चाहिए', 'खाना', 'किराना', 'नहीं', 'क्या', 'पर '];
const HINGLISH = ['kaunsa', 'konsa', 'kaun', 'kaunse', 'karoon', 'karun', 'karu', 'kya', 'hai', 'hain', 'kahan', 'kaha', 'khareed', 'kharid', 'kharidna', 'mein', 'pe', 'bharwana', 'bharna', 'lena', 'chahiye', 'mujhe', 'mera', 'meri', 'liye', 'wala', 'wali', 'raha', 'rahi', 'rahe', 'karna', 'khana', 'khaana', 'kirana', 'sabzi', 'accha', 'nahi', 'batao', 'dena', 'konsi', 'kaunsi', 'se', 'ka', 'ki', 'ke', 'ho', 'par', 'main'];
// Short words that are also common in English sentences ("par", "main", "ho") only count alongside another marker.
const WEAK = new Set(['se', 'ka', 'ki', 'ke', 'ho', 'par', 'main']);
const MR_LATIN = ['kontya', 'konta', 'konte', 'kuthe', 'aahe', 'ahe', 'vapru', 'vaparu', 'ghetoy', 'kartoy', 'kartay', 'sathi', 'mala', 'bharaycha', 'jevan'];

/** Decide which language to reply in, from what the user actually said. */
export function detectLanguage(text: string, fallback: Lang = 'en'): Lang {
  const t = text.toLowerCase();
  if (DEVANAGARI.test(t)) {
    const padded = ` ${t} `;
    const mr = MR_MARKERS.filter((m) => padded.includes(m)).length;
    const hi = HI_MARKERS.filter((m) => padded.includes(m)).length;
    if (mr > hi) return 'mr';
    if (hi > mr) return 'hi';
    return fallback === 'mr' ? 'mr' : 'hi';
  }
  const words = t.split(/[^a-z]+/).filter(Boolean);
  if (words.length === 0) return fallback;
  if (words.some((w) => MR_LATIN.includes(w))) return 'mr';
  const hits = words.filter((w) => HINGLISH.includes(w));
  const strong = hits.filter((w) => !WEAK.has(w)).length;
  if (strong >= 1 || hits.length >= 2) return 'hinglish';
  return 'en';
}

const CATEGORY_WORDS: Record<Category, string[]> = {
  fuel: ['petrol', 'diesel', 'fuel', 'cng', 'petrol pump', 'gas station', 'पेट्रोल', 'डीजल', 'डिझेल', 'ईंधन', 'इंधन'],
  groceries: ['grocery', 'groceries', 'kirana', 'sabzi', 'sabji', 'vegetables', 'supermarket', 'ration', 'milk', 'doodh', 'किराना', 'किराने', 'किराणा', 'राशन', 'सब्ज़ी', 'सब्जी', 'भाजी', 'सुपरमार्केट', 'दूध'],
  dining: ['restaurant', 'dinner', 'lunch', 'breakfast', 'cafe', 'coffee', 'food', 'khana', 'khaana', 'dine', 'dining', 'pizza', 'biryani', 'jevan', 'रेस्टोरेंट', 'रेस्टॉरंट', 'रेस्टोरेन्ट', 'खाना', 'खाने', 'जेवण', 'डिनर', 'नाश्ता', 'कैफे'],
  online: ['online', 'website', 'ecommerce', 'e-commerce', 'ऑनलाइन', 'ऑनलाईन'],
  travel: ['flight', 'flights', 'train', 'hotel', 'travel', 'trip', 'ticket', 'tickets', 'cab', 'taxi', 'airline', 'यात्रा', 'फ्लाइट', 'फ्लाईट', 'ट्रेन', 'टिकट', 'तिकीट', 'होटल', 'प्रवास', 'विमान', 'कैब', 'टैक्सी'],
  other: ['clothes', 'kapde', 'electronics', 'mobile', 'phone', 'shoes', 'furniture', 'medicine', 'pharmacy', 'कपड़े', 'कपडे', 'मोबाइल', 'दवाई', 'औषध'],
};

export interface Intent {
  category: Category | null;
  merchant: string | null; // merchant id
  amount: number | null;
}

/** Latin aliases match on word boundaries, Devanagari ones as substrings (JS \b is ASCII-only). */
function findWord(text: string, word: string): number {
  if (DEVANAGARI.test(word)) return text.indexOf(word);
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).exec(text);
  return m ? m.index + m[1].length : -1;
}

const DEV_DIGITS = '०१२३४५६७८९';

export function parseAmount(text: string): number | null {
  const t = text
    .toLowerCase()
    .replace(/[०-९]/g, (d) => String(DEV_DIGITS.indexOf(d)))
    .replace(/(\d),(?=\d)/g, '$1');
  const m = /(\d+(?:\.\d+)?)\s*(k\b|thousand|hazaar|hazar|हज़ार|हजार|lakh|lac|लाख)?/.exec(t);
  if (!m) return null;
  let n = parseFloat(m[1]);
  const unit = m[2] ?? '';
  if (/lakh|lac|लाख/.test(unit)) n *= 100000;
  else if (unit) n *= 1000;
  return n >= 10 ? n : null; // single digits are usually "1 card", not rupees
}

export function parseIntent(text: string, merchants: Merchant[]): Intent {
  const t = ` ${text.toLowerCase()} `;
  let best: { pos: number; merchant: Merchant } | null = null;
  for (const m of merchants) {
    for (const a of m.aliases) {
      const pos = findWord(t, a.toLowerCase());
      if (pos >= 0 && (!best || pos < best.pos)) best = { pos, merchant: m };
    }
  }
  if (best) return { category: best.merchant.category, merchant: best.merchant.id, amount: parseAmount(text) };

  let cat: { pos: number; c: Category } | null = null;
  for (const c of Object.keys(CATEGORY_WORDS) as Category[]) {
    for (const w of CATEGORY_WORDS[c]) {
      const pos = findWord(t, w);
      if (pos >= 0 && (!cat || pos < cat.pos)) cat = { pos, c };
    }
  }
  return { category: cat?.c ?? null, merchant: null, amount: parseAmount(text) };
}

/** Card ids mentioned in free speech, e.g. "mere paas Regalia aur SBI Cashback hai". */
export function matchCards(text: string, cards: Card[]): string[] {
  const t = ` ${text.toLowerCase()} `;
  return cards.filter((c) => c.aliases.some((a) => findWord(t, a.toLowerCase()) >= 0)).map((c) => c.id);
}

// ---------- phrasing ----------

const CAT_LABEL: Record<Lang, Record<Category, string>> = {
  en: { fuel: 'fuel', groceries: 'groceries', dining: 'dining', online: 'online shopping', travel: 'travel', other: 'everyday spends' },
  hinglish: { fuel: 'fuel', groceries: 'grocery', dining: 'khane', online: 'online shopping', travel: 'travel', other: 'baaki kharchon' },
  // Hindi and Marathi replies are written the way people speak them: everyday English words stay in Latin script,
  // which is also what Sarvam's voices read best.
  hi: { fuel: 'fuel', groceries: 'grocery', dining: 'खाने', online: 'online shopping', travel: 'travel', other: 'बाकी खर्चों' },
  // Marathi fuses the postposition onto native words (जेवण + वर = जेवणावर); English words keep it separate.
  mr: { fuel: 'fuel वर', groceries: 'grocery वर', dining: 'जेवणावर', online: 'online shopping वर', travel: 'travel वर', other: 'इतर खर्चावर' },
};

const CAT_TITLE: Record<Category, string> = {
  fuel: 'Fuel',
  groceries: 'Groceries',
  dining: 'Dining',
  online: 'Online shopping',
  travel: 'Travel',
  other: 'Everyday spends',
};

export function categoryTitle(c: Category) {
  return CAT_TITLE[c];
}

export interface AnswerParts {
  card: string;
  rate: string; // already formatted, e.g. "5%"
  category: Category;
  merchantName?: string | null;
  waiver?: boolean;
}

export function headline(lang: Lang, card: string): string {
  return { en: `Use ${card}`, hinglish: `${card} use karo`, hi: `${card} use करो`, mr: `${card} use करा` }[lang];
}

/** One short reason, e.g. "5% back on fuel". */
export function reason(lang: Lang, p: AnswerParts): string {
  if (p.waiver) {
    return {
      en: `${p.rate} fuel surcharge waiver`,
      hinglish: `fuel surcharge pe ${p.rate} waiver`,
      hi: `fuel surcharge पर ${p.rate} waiver`,
      mr: `fuel surcharge वर ${p.rate} waiver`,
    }[lang];
  }
  const what = p.merchantName ?? CAT_LABEL[lang][p.category];
  return {
    en: `${p.rate} back on ${what}`,
    hinglish: `${what} pe ${p.rate} back`,
    hi: `${what} पर ${p.rate} cashback`,
    mr: p.merchantName ? `${what} वर ${p.rate} cashback` : `${what} ${p.rate} cashback`,
  }[lang];
}

/** The full spoken answer. */
export function spokenAnswer(lang: Lang, p: AnswerParts): string {
  const r = reason(lang, p);
  return {
    en: `Use ${p.card}. ${r}.`,
    hinglish: `${p.card} use karo. ${r} milega.`,
    hi: `${p.card} use करो। ${r} मिलेगा।`,
    mr: `${p.card} use करा. ${r} मिळेल.`,
  }[lang];
}

/**
 * Sarvam reads Indic words best in native script, so Hinglish is voiced from the Hindi text
 * (same spoken words: "use karo" and "use करो" sound alike); the browser voice keeps the Latin text.
 */
export const VOICE_LANG: Record<Lang, Lang> = { en: 'en', hinglish: 'hi', hi: 'hi', mr: 'mr' };

// Sarvam's hi-IN / mr-IN voices mispronounce Latin-script words, so the voiced line is written fully in Devanagari.
// Every English word that can reach a Hindi or Marathi reply (phrases, card names, store names) is listed;
// tests/nlu.test.ts fails if one is missing.
const DEV_COMMON: Record<string, string> = {
  card: 'कार्ड', cards: 'कार्ड्स', order: 'ऑर्डर', shopping: 'शॉपिंग', surcharge: 'सरचार्ज', grocery: 'ग्रोसरी', online: 'ऑनलाइन',
  pay: 'पे', icici: 'आईसीआईसीआई', swiggy: 'स्विगी', hdfc: 'एचडीएफसी', sbi: 'एसबीआई', regalia: 'रिगेलिया',
  flipkart: 'फ्लिपकार्ट', millennia: 'मिलेनिया', idfc: 'आईडीएफसी', first: 'फर्स्ट', wealth: 'वेल्थ', coral: 'कोरल',
  kotak: 'कोटक', league: 'लीग', sc: 'एससी', tata: 'टाटा', neu: 'न्यू', infinity: 'इन्फिनिटी', myntra: 'मिंत्रा',
  bigbasket: 'बिगबास्केट', blinkit: 'ब्लिंकिट', dmart: 'डीमार्ट', uber: 'उबर', ola: 'ओला', makemytrip: 'मेकमायट्रिप',
  cleartrip: 'क्लियरट्रिप', irctc: 'आईआरसीटीसी', indigo: 'इंडिगो', nykaa: 'नायका', reliance: 'रिलायंस',
  digital: 'डिजिटल', bookmyshow: 'बुकमायशो', indian: 'इंडियन', hp: 'एचपी', petrol: 'पेट्रोल', bharat: 'भारत',
  petroleum: 'पेट्रोलियम',
};
const DEV_WORDS: Record<'hi' | 'mr', Record<string, string>> = {
  hi: {
    ...DEV_COMMON, use: 'यूज़', store: 'स्टोर', add: 'ऐड', tap: 'टैप', cashback: 'कैशबैक', fuel: 'फ्यूल', waiver: 'वेवर',
    travel: 'ट्रैवल', amazon: 'अमेज़न', zomato: 'ज़ोमैटो', zepto: 'ज़ेप्टो', axis: 'ऐक्सिस', ace: 'ऐस', manhattan: 'मैनहैटन', oil: 'ऑयल',
  },
  mr: {
    ...DEV_COMMON, use: 'यूज', store: 'स्टोअर', add: 'ॲड', tap: 'टॅप', cashback: 'कॅशबॅक', fuel: 'फ्युएल', waiver: 'वेव्हर',
    travel: 'ट्रॅव्हल', amazon: 'ॲमेझॉन', zomato: 'झोमॅटो', zepto: 'झेप्टो', axis: 'ॲक्सिस', ace: 'एस', manhattan: 'मॅनहॅटन', oil: 'ऑइल',
  },
};

/** The line Sarvam should voice: Hindi and Marathi fully in Devanagari (other languages unchanged). */
export function voiceText(text: string, lang: Lang): string {
  if (lang !== 'hi' && lang !== 'mr') return text;
  const words = DEV_WORDS[lang];
  return text
    .replace(/[A-Za-z]+/g, (w) => words[w.toLowerCase()] ?? w)
    .replace(/ चं /g, 'चं ') // Marathi joins the possessive onto the word: कार्डचं
    .replace(/(\d+(?:\.\d+)?)%/g, (_, n) => `${n} ${lang === 'hi' ? 'प्रतिशत' : n === '1' ? 'टक्का' : 'टक्के'}`);
}

export const PHRASES = {
  whereShopping: { en: 'Where are you shopping?', hinglish: 'Kahan shopping kar rahe ho?', hi: 'कहाँ shopping कर रहे हो?', mr: 'कुठे shopping करताय?' },
  whichStore: { en: 'Which store is it?', hinglish: 'Kaunsa store hai?', hi: 'कौनसा store है?', mr: 'कोणतं store आहे?' },
  emptyWallet: { en: 'Add your cards first. Tap the wallet.', hinglish: 'Pehle apne cards add karo.', hi: 'पहले अपने cards add करो।', mr: 'आधी तुमचे cards add करा.' },
  greeting: { en: 'Hi there,', hinglish: 'Namaste,', hi: 'नमस्ते,', mr: 'नमस्कार,' },
  ask: { en: 'which card should you use?', hinglish: 'kaunsa card use karoon?', hi: 'कौनसा card use करूँ?', mr: 'कोणतं card use करू?' },
  cardsAdded: { en: 'Got it, added.', hinglish: 'Ho gaya, add kar diya.', hi: 'हो गया, add कर दिया।', mr: 'झालं, add केलं.' },
  noCardsHeard: { en: "I didn't catch a card name. Tap them instead.", hinglish: 'Card ka naam samajh nahi aaya. Tap karke chuno.', hi: 'Card का नाम समझ नहीं आया। Tap करके चुनो।', mr: 'Card चं नाव कळलं नाही. Tap करून निवडा.' },
} satisfies Record<string, Record<Lang, string>>;

export const SUGGESTIONS: Record<Lang, string[]> = {
  en: ['Filling petrol, which card?', 'Ordering on Swiggy', 'Groceries at DMart'],
  hinglish: ['Petrol bharwana hai, kaunsa card?', 'Amazon pe 2000 ka order', 'Dinner ke liye kaunsa card?'],
  hi: ['Petrol भरवाना है, कौनसा card?', 'Amazon पर shopping', 'Grocery के लिए कौनसा card?'],
  mr: ['Petrol भरायचं आहे, कोणतं card?', 'Swiggy वर order करतोय', 'DMart मध्ये grocery घेतोय'],
};

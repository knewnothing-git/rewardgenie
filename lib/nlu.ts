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
const MR_MARKERS = ['आहे', 'आहेत', 'कोणतं', 'कोणते', 'कोणता', 'कोणत्या', 'वापरू', 'करू', 'मी ', 'माझ्या', 'कुठे', 'घेतोय', 'घेते', 'करताय', 'साठी', 'मला', 'खरेदी करत', 'भरायचं', 'भरायचे', 'जेवण', 'किराणा', 'नाही', 'काय', 'मागवतोय', 'वर '];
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
  hi: { fuel: 'पेट्रोल', groceries: 'किराने', dining: 'खाने', online: 'ऑनलाइन शॉपिंग', travel: 'यात्रा', other: 'बाकी खर्चों' },
  // Marathi fuses the postposition: इंधन + वर = इंधनावर
  mr: { fuel: 'इंधनावर', groceries: 'किराण्यावर', dining: 'जेवणावर', online: 'ऑनलाइन खरेदीवर', travel: 'प्रवासावर', other: 'इतर खर्चावर' },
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
  return { en: `Use ${card}`, hinglish: `${card} use karo`, hi: `${card} इस्तेमाल करें`, mr: `${card} वापरा` }[lang];
}

/** One short reason, e.g. "5% back on fuel". */
export function reason(lang: Lang, p: AnswerParts): string {
  if (p.waiver) {
    return {
      en: `${p.rate} fuel surcharge waiver`,
      hinglish: `fuel surcharge pe ${p.rate} waiver`,
      hi: `पेट्रोल सरचार्ज पर ${p.rate} छूट`,
      mr: `इंधन अधिभारावर ${p.rate} सूट`,
    }[lang];
  }
  const what = p.merchantName ?? CAT_LABEL[lang][p.category];
  return {
    en: `${p.rate} back on ${what}`,
    hinglish: `${what} pe ${p.rate} back`,
    hi: `${what} पर ${p.rate} वापस`,
    mr: p.merchantName ? `${what} वर ${p.rate} परत` : `${what} ${p.rate} परत`,
  }[lang];
}

/** The full spoken answer. */
export function spokenAnswer(lang: Lang, p: AnswerParts): string {
  const r = reason(lang, p);
  return {
    en: `Use ${p.card}. ${r}.`,
    hinglish: `${p.card} use karo. ${r} milega.`,
    hi: `${p.card} इस्तेमाल करें। ${r} मिलेगा।`,
    mr: `${p.card} वापरा. ${r} मिळेल.`,
  }[lang];
}

export const PHRASES = {
  whereShopping: { en: 'Where are you shopping?', hinglish: 'Kahan khareed rahe ho?', hi: 'कहाँ खरीद रहे हो?', mr: 'कुठे खरेदी करताय?' },
  whichStore: { en: 'Which store is it?', hinglish: 'Kaunsa store hai?', hi: 'कौनसा स्टोर है?', mr: 'कोणतं दुकान आहे?' },
  emptyWallet: { en: 'Add your cards first. Tap the wallet.', hinglish: 'Pehle apne cards add karo.', hi: 'पहले अपने कार्ड जोड़ें।', mr: 'आधी तुमची कार्डं जोडा.' },
  greeting: { en: 'Hi there,', hinglish: 'Namaste,', hi: 'नमस्ते,', mr: 'नमस्कार,' },
  ask: { en: 'which card should you use?', hinglish: 'kaunsa card use karoon?', hi: 'कौनसा कार्ड इस्तेमाल करूँ?', mr: 'कोणतं कार्ड वापरू?' },
  cardsAdded: { en: 'Got it, added.', hinglish: 'Ho gaya, add kar diya.', hi: 'ठीक है, जोड़ दिया।', mr: 'झालं, जोडलं.' },
  noCardsHeard: { en: "I didn't catch a card name. Tap them instead.", hinglish: 'Card ka naam samajh nahi aaya. Tap karke chuno.', hi: 'कार्ड का नाम समझ नहीं आया। टैप करके चुनें।', mr: 'कार्डचं नाव कळलं नाही. टॅप करून निवडा.' },
} satisfies Record<string, Record<Lang, string>>;

export const SUGGESTIONS: Record<Lang, string[]> = {
  en: ['Filling petrol, which card?', 'Ordering on Swiggy', 'Groceries at DMart'],
  hinglish: ['Petrol bharwana hai, kaunsa card?', 'Amazon pe 2000 ka order', 'Dinner ke liye kaunsa card?'],
  hi: ['पेट्रोल भरवाना है, कौनसा कार्ड?', 'अमेज़न पर शॉपिंग', 'किराने के लिए कौनसा कार्ड?'],
  mr: ['पेट्रोल भरायचं आहे, कोणतं कार्ड?', 'स्विगीवर जेवण मागवतोय', 'किराणा खरेदी करताय'],
};

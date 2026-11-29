import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectLanguage, parseIntent, parseAmount, matchCards, spokenAnswer, reason, headline, SUGGESTIONS, PHRASES, voiceText } from '../lib/nlu.ts';
import { recommend, formatRate, type RulesFile } from '../lib/recommend.ts';

const rules: RulesFile = JSON.parse(readFileSync(new URL('../data/cards.json', import.meta.url), 'utf8'));

test('detects the language the user spoke', () => {
  assert.equal(detectLanguage('kaunsa card use karoon?'), 'hinglish');
  assert.equal(detectLanguage('Petrol bharwana hai, kaunsa card?'), 'hinglish');
  assert.equal(detectLanguage('Which card should I use for petrol?'), 'en');
  assert.equal(detectLanguage('Ordering on Swiggy'), 'en');
  assert.equal(detectLanguage('I live in the main city'), 'en');
  assert.equal(detectLanguage('कौनसा कार्ड इस्तेमाल करूँ?'), 'hi');
  assert.equal(detectLanguage('पेट्रोल भरवाना है'), 'hi');
  assert.equal(detectLanguage('कोणतं कार्ड वापरू?'), 'mr');
  assert.equal(detectLanguage('पेट्रोल भरायचं आहे'), 'mr');
  assert.equal(detectLanguage('kuthe vapru card'), 'mr');
  assert.equal(detectLanguage('पेट्रोल', 'mr'), 'mr', 'ambiguous Devanagari falls back to the chosen language');
});

test('parses merchant, category and amount', () => {
  assert.deepEqual(parseIntent('Amazon pe 2000 ka order', rules.merchants), { category: 'online', merchant: 'amazon', amount: 2000 });
  assert.deepEqual(parseIntent('petrol bharwana hai', rules.merchants), { category: 'fuel', merchant: null, amount: null });
  assert.equal(parseIntent('dinner ke liye kaunsa card', rules.merchants).category, 'dining');
  assert.equal(parseIntent('स्विगीवर जेवण मागवतोय', rules.merchants).merchant, 'swiggy');
  assert.equal(parseIntent('किराने के लिए कौनसा कार्ड?', rules.merchants).category, 'groceries');
  assert.equal(parseIntent('flight book karni hai', rules.merchants).category, 'travel');
  assert.equal(parseIntent('Nykaa pe lipstick', rules.merchants).merchant, 'nykaa');
  assert.equal(parseIntent('Reliance Digital se TV le raha hoon', rules.merchants).merchant, 'reliancedigital');
  assert.equal(parseIntent('kaunsa card use karoon?', rules.merchants).category, null, 'no category means ask a follow-up');
  assert.equal(parseIntent('I am at the olive garden', rules.merchants).merchant, null, 'aliases match whole words only');
});

test('parses spoken amounts', () => {
  assert.equal(parseAmount('2 hazaar ka petrol'), 2000);
  assert.equal(parseAmount('₹1,500 groceries'), 1500);
  assert.equal(parseAmount('१२०० का खाना'), 1200);
  assert.equal(parseAmount('1.5 lakh ka phone'), 150000);
  assert.equal(parseAmount('5k on flights'), 5000);
  assert.equal(parseAmount('no amount here'), null);
});

test('matches card names spoken during onboarding', () => {
  assert.deepEqual(matchCards('mere paas Regalia aur SBI Cashback hai', rules.cards).sort(), ['hdfc-regalia', 'sbi-cashback']);
  assert.deepEqual(matchCards('मेरे पास मिलेनिया और कोरल है', rules.cards).sort(), ['hdfc-millennia', 'icici-coral']);
  assert.deepEqual(matchCards('I have a place card', rules.cards), [], 'ace must not match inside place');
});

test('end to end: a Hinglish question gets a correct Hinglish reply with a reason', () => {
  const text = 'Amazon pe shopping kar raha hoon, kaunsa card use karoon?';
  const lang = detectLanguage(text);
  const intent = parseIntent(text, rules.merchants);
  const rec = recommend(rules.cards, ['hdfc-regalia', 'amazon-pay-icici', 'axis-ace'], {
    category: intent.category!,
    merchant: intent.merchant,
  })!;
  assert.equal(lang, 'hinglish');
  assert.equal(rec.card.id, 'amazon-pay-icici');
  const spoken = spokenAnswer(lang, { card: rec.card.short, rate: formatRate(rec.rule.rate), category: intent.category!, merchantName: 'Amazon' });
  assert.equal(spoken, 'Amazon Pay ICICI use karo. Amazon pe 5% back milega.');
});

test('replies are phrased per language', () => {
  const p = { card: 'HDFC Regalia', rate: '5%', category: 'travel' as const };
  assert.equal(headline('en', 'HDFC Regalia'), 'Use HDFC Regalia');
  assert.equal(reason('en', p), '5% back on travel');
  assert.equal(reason('hi', p), 'travel पर 5% cashback');
  assert.equal(reason('mr', p), 'travel वर 5% cashback');
  assert.equal(reason('en', { ...p, category: 'fuel', rate: '1%', waiver: true }), '1% fuel surcharge waiver');
});

test('Marathi+English and Hindi+English lines are recognised', () => {
  for (const s of SUGGESTIONS.mr) assert.equal(detectLanguage(s), 'mr', s);
  for (const s of SUGGESTIONS.hi) assert.equal(detectLanguage(s), 'hi', s);
  assert.equal(detectLanguage('Swiggy वर order करायचंय, कोणतं card use करू?'), 'mr');
  assert.equal(parseIntent('swiggy वर order करतोय', rules.merchants).merchant, 'swiggy');
  assert.equal(parseIntent('dmart मध्ये grocery घेतोय', rules.merchants).merchant, 'dmart');
});

test('Marathi spellings of Amazon are recognised', () => {
  for (const s of ['अमेझॉन वर headphones घेतोय', 'अमेझान वर shopping करतोय']) assert.equal(parseIntent(s, rules.merchants).merchant, 'amazon', s);
});

test('Hindi and Marathi voice lines are fully Devanagari for every card, store and phrase', () => {
  assert.equal(voiceText('Swiggy HDFC use करा. Swiggy वर 10% cashback मिळेल.', 'mr'), 'स्विगी एचडीएफसी यूज करा. स्विगी वर 10 टक्के कॅशबॅक मिळेल.');
  assert.equal(voiceText('Amazon पर 5% cashback मिलेगा।', 'hi'), 'अमेज़न पर 5 प्रतिशत कैशबैक मिलेगा।');
  assert.equal(voiceText('Use Amazon Pay ICICI. 5% back.', 'en'), 'Use Amazon Pay ICICI. 5% back.');
  assert.equal(voiceText('fuel surcharge वर 1% waiver मिळेल. Card चं नाव', 'mr'), 'फ्युएल सरचार्ज वर 1 टक्का वेव्हर मिळेल. कार्डचं नाव');
  for (const lang of ['hi', 'mr'] as const) {
    const lines = Object.values(PHRASES).map((p) => p[lang]).concat(SUGGESTIONS[lang]);
    for (const card of rules.cards)
      for (const m of [...rules.merchants.map((x) => x.name), null])
        for (const category of ['fuel', 'groceries', 'dining', 'online', 'travel', 'other'] as const)
          for (const waiver of [false, true]) lines.push(spokenAnswer(lang, { card: card.short, rate: '7.5%', category, merchantName: m, waiver }));
    for (const l of lines) assert.doesNotMatch(voiceText(l, lang), /[A-Za-z%]/, `${lang}: ${l}`);
  }
});

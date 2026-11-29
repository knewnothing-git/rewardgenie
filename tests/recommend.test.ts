import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recommend, score, formatRate, CATEGORIES, type RulesFile } from '../lib/recommend.ts';

const rules: RulesFile = JSON.parse(readFileSync(new URL('../data/cards.json', import.meta.url), 'utf8'));
const { cards } = rules;
const card = (id: string) => cards.find((c) => c.id === id)!;

test('rules file covers the 10 required cards with every category, a date and a source', () => {
  const required = [
    'hdfc-regalia', 'sbi-cashback', 'amazon-pay-icici', 'flipkart-axis', 'hdfc-millennia',
    'axis-ace', 'idfc-first-wealth', 'icici-coral', 'kotak-league', 'sc-manhattan',
  ];
  for (const id of required) assert.ok(card(id), `missing ${id}`);
  for (const c of cards) {
    for (const cat of CATEGORIES) {
      const r = c.categories[cat];
      assert.ok(r, `${c.id} missing ${cat}`);
      assert.equal(typeof r.rate, 'number');
      assert.ok(r.note.length > 0);
    }
    assert.match(c.last_verified, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(c.source, /^https:\/\//);
  }
  assert.equal(new Set(cards.map((c) => c.id)).size, cards.length, 'card ids must be unique');
});

test('every merchant rule points at a merchant that exists', () => {
  const ids = new Set(rules.merchants.map((m) => m.id));
  for (const c of cards) for (const m of Object.keys(c.merchants ?? {})) assert.ok(ids.has(m), `${c.id} -> ${m}`);
});

test('online spend: SBI Cashback beats Regalia and Coral', () => {
  const r = recommend(cards, ['hdfc-regalia', 'icici-coral', 'sbi-cashback'], { category: 'online' })!;
  assert.equal(r.card.id, 'sbi-cashback');
  assert.equal(r.rule.rate, 5);
  assert.equal(r.ranked.length, 3);
  assert.equal(r.ranked[2].card.id, 'icici-coral');
});

test('merchant rule beats category rule; on a tie the uncapped card wins', () => {
  // Both are 5% on Amazon; Amazon Pay ICICI is uncapped so it wins the tie.
  const r = recommend(cards, ['sbi-cashback', 'amazon-pay-icici'], { category: 'online', merchant: 'amazon' })!;
  assert.equal(r.card.id, 'amazon-pay-icici');
  assert.equal(r.matched, 'merchant');
});

test('Flipkart Axis wins on Myntra with 7.5%', () => {
  const r = recommend(cards, ['hdfc-millennia', 'flipkart-axis'], { category: 'online', merchant: 'myntra' })!;
  assert.equal(r.card.id, 'flipkart-axis');
  assert.equal(r.rule.rate, 7.5);
});

test('Swiggy HDFC gives 10% on Swiggy', () => {
  const r = recommend(cards, ['axis-ace', 'hdfc-swiggy', 'hdfc-millennia'], { category: 'dining', merchant: 'swiggy' })!;
  assert.equal(r.card.id, 'hdfc-swiggy');
  assert.equal(r.rule.rate, 10);
});

test('groceries: SC Manhattan 5% beats Axis Ace 1.5%', () => {
  const r = recommend(cards, ['axis-ace', 'sc-manhattan'], { category: 'groceries' })!;
  assert.equal(r.card.id, 'sc-manhattan');
});

test('monthly cap: a huge grocery bill pushes Manhattan below Axis Ace', () => {
  // ₹1,00,000 at 5% would be ₹5,000, but the cap is ₹500; the remaining ₹90,000 earns 0.5%.
  const m = score(card('sc-manhattan'), { category: 'groceries', amount: 100000 });
  assert.equal(m.reward, 500 + 90000 * 0.005);
  assert.equal(m.effectiveRate, 0.95);
  const r = recommend(cards, ['sc-manhattan', 'axis-ace'], { category: 'groceries', amount: 100000 })!;
  assert.equal(r.card.id, 'axis-ace');
  assert.equal(r.reward, 1500);
});

test('below the cap the full rate applies and the reward is reported', () => {
  const s = score(card('sbi-cashback'), { category: 'online', amount: 2000 });
  assert.equal(s.effectiveRate, 5);
  assert.equal(s.reward, 100);
});

test('fuel: surcharge waiver cards beat cards with no fuel benefit', () => {
  const r = recommend(cards, ['sc-manhattan', 'hdfc-regalia'], { category: 'fuel' })!;
  assert.equal(r.card.id, 'hdfc-regalia');
  assert.equal(r.rule.kind, 'waiver');
});

test('travel: Regalia 5X on SmartBuy flights (6.25%) beats Axis Ace 1.5%', () => {
  const r = recommend(cards, ['axis-ace', 'hdfc-regalia'], { category: 'travel' })!;
  assert.equal(r.card.id, 'hdfc-regalia');
  assert.equal(r.rule.rate, 6.25);
});

test('HDFC Regalia Gold follows the 2026-11-29 terms', () => {
  const regalia = card('hdfc-regalia');
  assert.equal(regalia.last_verified, '2026-11-29');
  assert.equal(regalia.indicative, undefined);
  // 5 points per ₹200 at ₹0.50 a point = 1.25%; 5X = 6.25%; 50,000 points ≈ ₹25,000 cap.
  for (const cat of ['groceries', 'dining', 'online', 'other'] as const) {
    assert.equal(regalia.categories[cat].rate, 1.25, cat);
    assert.equal(regalia.categories[cat].cap, 25000, cat);
  }
  for (const m of ['myntra', 'nykaa', 'reliancedigital']) assert.equal(regalia.merchants![m].rate, 6.25, m);
  // Fuel: no reward points, only the 1% surcharge waiver.
  assert.equal(regalia.categories.fuel.kind, 'waiver');
  assert.equal(regalia.categories.fuel.rate, 1);
});

test('Regalia 5X brands: wins on Nykaa and Reliance Digital, loses Myntra to Flipkart Axis 7.5%', () => {
  assert.equal(recommend(cards, ['sbi-cashback', 'hdfc-regalia'], { category: 'online', merchant: 'nykaa' })!.card.id, 'hdfc-regalia');
  assert.equal(recommend(cards, ['axis-ace', 'hdfc-regalia'], { category: 'other', merchant: 'reliancedigital' })!.card.id, 'hdfc-regalia');
  assert.equal(recommend(cards, ['hdfc-regalia', 'flipkart-axis'], { category: 'online', merchant: 'myntra' })!.card.id, 'flipkart-axis');
});

test('Regalia everyday spend: 1.25% loses to Kotak League 1.33%', () => {
  const r = recommend(cards, ['hdfc-regalia', 'kotak-league'], { category: 'dining' })!;
  assert.equal(r.card.id, 'kotak-league');
});

test('equal uncapped rates keep wallet order', () => {
  assert.equal(recommend(cards, ['amazon-pay-icici', 'flipkart-axis'], { category: 'dining' })!.card.id, 'amazon-pay-icici');
  assert.equal(recommend(cards, ['flipkart-axis', 'amazon-pay-icici'], { category: 'dining' })!.card.id, 'flipkart-axis');
});

test('exactly the five not-yet-rechecked cards are marked indicative', () => {
  const flagged = cards.filter((c) => c.indicative).map((c) => c.id).sort();
  assert.deepEqual(flagged, ['icici-coral', 'idfc-first-wealth', 'kotak-league', 'sc-manhattan', 'tata-neu-infinity']);
});

test('empty or unknown wallet returns null; unknown ids are ignored', () => {
  assert.equal(recommend(cards, [], { category: 'fuel' }), null);
  assert.equal(recommend(cards, ['nope'], { category: 'fuel' }), null);
  assert.equal(recommend(cards, ['nope', 'axis-ace'], { category: 'other' })!.card.id, 'axis-ace');
});

test('formatRate', () => {
  assert.equal(formatRate(5), '5%');
  assert.equal(formatRate(1.33), '1.33%');
  assert.equal(formatRate(7.5), '7.5%');
  assert.equal(formatRate(0.75), '0.75%');
});

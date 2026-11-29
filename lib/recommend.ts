// Pure recommendation logic. No imports at runtime so `node --test` can load it directly.

export type Category = 'fuel' | 'groceries' | 'dining' | 'online' | 'travel' | 'other';
export const CATEGORIES: Category[] = ['fuel', 'groceries', 'dining', 'online', 'travel', 'other'];

export interface Rule {
  rate: number; // % of spend returned as value
  cap?: number | null; // max reward in INR per month for this rule
  kind?: 'waiver';
  note: string;
}

export interface Card {
  id: string;
  name: string;
  short: string;
  issuer: string;
  colors: [string, string];
  last_verified: string;
  indicative?: boolean; // rates not re-checked against the issuer; the UI says so instead of a verified date
  source: string;
  aliases: string[];
  categories: Record<Category, Rule>;
  merchants?: Record<string, Rule>;
}

export interface Merchant {
  id: string;
  name: string;
  category: Category;
  aliases: string[];
}

export interface RulesFile {
  categories: Category[];
  merchants: Merchant[];
  cards: Card[];
}

export interface Query {
  category: Category;
  merchant?: string | null; // merchant id
  amount?: number | null; // INR, optional
}

export interface Scored {
  card: Card;
  rule: Rule;
  matched: 'merchant' | 'category';
  effectiveRate: number; // rate after the monthly cap, when an amount is known
  reward: number | null; // INR back for `amount`, when known
}

export interface Recommendation extends Scored {
  ranked: Scored[]; // every wallet card, best first
}

/** Reward for one card on one purchase, honouring the rule's monthly cap. */
export function score(card: Card, q: Query): Scored {
  const merchantRule = q.merchant ? card.merchants?.[q.merchant] : undefined;
  const rule = merchantRule ?? card.categories[q.category] ?? card.categories.other;
  const matched = merchantRule ? 'merchant' : 'category';
  const amount = q.amount && q.amount > 0 ? q.amount : null;
  if (!amount) return { card, rule, matched, effectiveRate: rule.rate, reward: null };

  const baseRate = card.categories.other.rate;
  let reward = (amount * rule.rate) / 100;
  if (rule.cap != null && reward > rule.cap) {
    // Spend beyond the cap only earns the card's base rate.
    const spendAtFullRate = (rule.cap * 100) / rule.rate;
    reward = rule.cap + ((amount - spendAtFullRate) * baseRate) / 100;
  }
  return { card, rule, matched, effectiveRate: round2((reward / amount) * 100), reward: round2(reward) };
}

/**
 * Best card in the wallet for a purchase. Ties go to the uncapped rule, then to wallet order.
 * Returns null when the wallet has no known cards.
 */
export function recommend(cards: Card[], walletIds: string[], q: Query): Recommendation | null {
  const wallet = walletIds.map((id) => cards.find((c) => c.id === id)).filter((c): c is Card => Boolean(c));
  if (wallet.length === 0) return null;
  const ranked = wallet
    .map((card) => score(card, q))
    .sort((a, b) => b.effectiveRate - a.effectiveRate || Number(a.rule.cap != null) - Number(b.rule.cap != null));
  return { ...ranked[0], ranked };
}

export function formatRate(rate: number): string {
  return `${Number.isInteger(rate) ? rate : rate.toFixed(2).replace(/0$/, '')}%`;
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

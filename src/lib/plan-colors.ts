// Tree card colour by the plan a member bought, chosen by the plan's rupee price so a plan added later still gets a sensible colour.
export type PlanTier = { key: 'pink' | 'green' | 'golden' | 'royal'; color: string; label: string };

export const PLAN_TIERS: PlanTier[] = [
  { key: 'pink', color: '#ec4899', label: '₹2,500 plan' },
  { key: 'green', color: '#16a34a', label: '₹5,000 plan' },
  { key: 'golden', color: '#d4a017', label: '₹10,000 plan' },
  { key: 'royal', color: '#4169e1', label: '₹20,000 plan' },
];

export function planTier(priceInr: number): PlanTier {
  const p = Number(priceInr) || 0;
  return p < 5000 ? PLAN_TIERS[0] : p < 10000 ? PLAN_TIERS[1] : p < 20000 ? PLAN_TIERS[2] : PLAN_TIERS[3];
}

/** Card colour for an activated member who has no plan (e.g. the Company Users) or whose plan is no longer on sale. */
export const NO_PLAN_COLOR = '#64748b';

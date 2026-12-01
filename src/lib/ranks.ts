// The 17-rank ladder from the business-plan brochure (pages 31-33). Ranks are earned by PAIRS (1 pair = 2,500 BV on the left matched
// with 2,500 BV on the right) and are cumulative. Pure (no database / browser APIs) so the dashboard, the tree and tests share it.
export const PAIR_BV = 2500;

export type Rank = {
  slug: string; name: string; level: number; pairs: number; teamBv: number;
  reward: string; bonus: string; royalty: string; color: string; // color = base of the dashboard theme
};

const row = (level: number, slug: string, name: string, pairs: number, reward: string, bonus: string, royalty: string, color: string): Rank =>
  ({ level, slug, name, pairs, teamBv: pairs * PAIR_BV, reward, bonus, royalty, color });

export const RANK_LADDER: Rank[] = [
  row(1, 'star-gold', 'Star Gold', 5, 'Bag + Diary', '₹500', '—', '#f59e0b'),
  row(2, 'bronze-star', 'Bronze Star', 20, 'Mixer Grinder', '₹1,000', '—', '#b45f2b'),
  row(3, 'silver-star', 'Silver Star', 70, 'Watch', '₹5,000', '—', '#8a97a8'),
  row(4, 'gold-star', 'Gold Star', 170, 'Silver Brick', '₹10,000', '5%', '#d4a017'),
  row(5, 'emerald', 'Emerald', 370, '32-inch TV', '₹25,000', '4%', '#059669'),
  row(6, 'platinum', 'Platinum', 770, 'Laptop', '₹50,000', '3%', '#7c8da3'),
  row(7, 'topaz', 'Topaz', 1570, 'Barmer Tour', '₹1 Lakh', '3%', '#ea580c'),
  row(8, 'sapphire', 'Sapphire', 3170, 'Jaisalmer Tour', '₹1.5 Lakh', '2%', '#1d4ed8'),
  row(9, 'diamond', 'Diamond', 6370, 'Nainital Tour', '₹2 Lakh', '2%', '#0891b2'),
  row(10, 'blue-diamond', 'Blue Diamond', 12770, 'Car Fund', '₹2.5 Lakh', '1%', '#3b5bdb'),
  row(11, 'black-diamond', 'Black Diamond', 25640, 'Thailand Tour', '₹5 Lakh', '1%', '#1f2937'),
  row(12, 'ruby-diamond', 'Ruby Diamond', 51570, 'Malaysia Tour', '₹10 Lakh', '1%', '#be123c'),
  row(13, 'ambassador', 'Ambassador', 102440, 'Dubai Tour', '₹20 Lakh', '1%', '#7c3aed'),
  row(14, 'crown-ambassador', 'Crown Ambassador', 207570, 'Manali Tour', '₹30 Lakh', '1%', '#9333ea'),
  row(15, 'royal-ambassador', 'Royal Ambassador', 401514, 'Goa Tour', '₹40 Lakh', '1%', '#c026d3'),
  row(16, 'crown-president', 'Crown President', 915570, 'Ujjain Yatra', '₹50 Lakh', '1%', '#991b1b'),
  row(17, 'company-king', 'Company King', 1951571, 'Dwarka Yatra', '₹1 Crore', '1% (+ Kanyadan ₹5,00,000)', '#a16207'),
];

/** Completed pairs: the weaker leg's BV in whole 2,500 BV units (cumulative because BV only grows). */
export const pairsOf = (leftBV: unknown, rightBV: unknown) => Math.floor(Math.max(0, Math.min(Number(leftBV) || 0, Number(rightBV) || 0)) / PAIR_BV);

/** Highest rank reached, or null below 5 pairs. */
export function rankOf(pairs: number): Rank | null {
  let reached: Rank | null = null;
  for (const rank of RANK_LADDER) if (pairs >= rank.pairs) reached = rank;
  return reached;
}

export const nextRank = (pairs: number): Rank | null => RANK_LADDER.find((rank) => pairs < rank.pairs) ?? null;

/** Progress (0-100) from the current rank's pairs to the next rank's pairs. */
export function rankProgress(pairs: number) {
  const current = rankOf(pairs), next = nextRank(pairs);
  if (!next) return 100;
  const from = current?.pairs ?? 0;
  return Math.max(0, Math.min(100, Math.round(((pairs - from) / (next.pairs - from)) * 100)));
}

// ---- Theme colours: one base colour per rank, everything else is derived so the palettes stay consistent ----
const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb: number[]) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a: string, b: string, t: number) => { const x = parse(a), y = parse(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };
const shade = (hex: string, t: number) => mix(hex, '#000000', t);
const tint = (hex: string, t: number) => mix(hex, '#ffffff', t);
function hslTriple(hex: string) {
  const [r, g, b] = parse(hex).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return `${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
}

/** CSS custom properties that re-colour the dashboard (`.vx`) for a rank, for light or dark mode. */
export function rankThemeVars(rank: Rank, dark: boolean): Record<string, string> {
  const c = rank.color;
  const accent = dark ? tint(c, 0.3) : c;
  const on = dark ? tint(c, 0.3) : shade(c, 0.4);
  const soft = dark ? mix(c, '#0a1410', 0.78) : tint(c, 0.88);
  const g1 = tint(c, 0.2), g2 = c, g3 = shade(c, 0.5);
  return {
    '--vx-accent': accent, '--vx-on': on, '--vx-accent-soft': soft,
    '--vx-g1': g1, '--vx-g2': g2, '--vx-g3': g3,
    '--vx-b1': shade(c, 0.7), '--vx-b2': shade(c, 0.45), '--vx-b3': c,
    '--primary': hslTriple(dark ? tint(c, 0.25) : shade(c, 0.15)),
    '--ring': hslTriple(c),
  };
}

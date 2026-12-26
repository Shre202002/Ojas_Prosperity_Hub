import { getPackageConfig, getActiveBvRate, withComputedPrice } from './package-config';
import { collection } from './mongodb';
import { getProductsByIds } from './catalog';
import { BV_TOLERANCE, isPlanFilled } from './bv-plan';

/** Rebuilds the price and BV of a plan purchase from the catalog (the client is untrusted) and requires the plan's BV window to be filled. */
export async function buildPlanQuote(packageId: string, items: { id: string; qty: number }[]) {
  const pkg = await getPackageConfig(packageId);
  if (!pkg) throw new Error('Invalid or inactive package selected.');
  if (!Array.isArray(items) || !items.length || items.length > 100) throw new Error('Choose the products for your plan first.');
  const wanted = items.map((i) => ({ id: String(i.id || ''), qty: Number(i.qty) }));
  if (wanted.some((i) => !i.id || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > 20)) throw new Error('Invalid product selection.');
  const products = await getProductsByIds(wanted.map((i) => i.id));
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = wanted.map((i) => {
    const p = byId.get(i.id);
    if (!p || !p.inStock) throw new Error('A product in your cart is no longer available.');
    if (p.maxOrderQty && i.qty > p.maxOrderQty) throw new Error(`${p.name}: maximum ${p.maxOrderQty} per order.`);
    return { id: p.id, name: p.name, qty: i.qty, bv: p.bv };
  });
  const totalBv = lines.reduce((sum, l) => sum + l.qty * l.bv, 0);
  if (!isPlanFilled(pkg, totalBv)) throw new Error(`Your products total ${totalBv} BV; this plan needs ${pkg.bv - BV_TOLERANCE}–${pkg.bv} BV.`);
  const rateAtQuote = Number(pkg.bvRate || 1);
  const priceAtQuote = Math.round(pkg.bv * rateAtQuote * 100) / 100;
  return { pkg, lines, totalBv, rateAtQuote, priceAtQuote };
}

/**
 * Upgrade from the plan the member holds to a higher plan: they pay only the difference and choose products worth the BV difference.
 * The current plan may have been deactivated since, so it is read without the "active" filter.
 */
export async function buildUpgradeQuote(currentPackageId: string | null | undefined, targetPackageId: string, items: { id: string; qty: number }[]) {
  const stored = currentPackageId ? await (await collection<any>('packages')).findOne({ id: currentPackageId }) : null;
  if (!stored) throw new Error('Only members who bought a plan can upgrade it.');
  const target = await getPackageConfig(targetPackageId);
  if (!target) throw new Error('Invalid or inactive package selected.');
  const current = withComputedPrice(stored, await getActiveBvRate());
  if (!(target.bv > current.bv)) throw new Error('Choose a plan higher than your current plan.');
  const diffBv = target.bv - current.bv;
  if (!Array.isArray(items) || !items.length || items.length > 100) throw new Error('Choose the products for your upgrade first.');
  const wanted = items.map((i) => ({ id: String(i.id || ''), qty: Number(i.qty) }));
  if (wanted.some((i) => !i.id || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > 20)) throw new Error('Invalid product selection.');
  const byId = new Map((await getProductsByIds(wanted.map((i) => i.id))).map((p) => [p.id, p]));
  const lines = wanted.map((i) => {
    const p = byId.get(i.id);
    if (!p || !p.inStock) throw new Error('A product in your cart is no longer available.');
    if (p.maxOrderQty && i.qty > p.maxOrderQty) throw new Error(`${p.name}: maximum ${p.maxOrderQty} per order.`);
    return { id: p.id, name: p.name, qty: i.qty, bv: p.bv };
  });
  const totalBv = lines.reduce((sum, l) => sum + l.qty * l.bv, 0);
  if (!isPlanFilled({ bv: diffBv }, totalBv)) throw new Error(`Your products total ${totalBv} BV; this upgrade needs ${diffBv - BV_TOLERANCE}–${diffBv} BV.`);
  const rateAtQuote = Number(target.bvRate || 1);
  return { current, target, diffBv, lines, totalBv, rateAtQuote, priceAtQuote: Math.round(diffBv * rateAtQuote * 100) / 100 };
}

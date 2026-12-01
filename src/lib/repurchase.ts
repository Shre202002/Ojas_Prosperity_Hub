import type { ClientSession, Db } from 'mongodb';
import { getProductsByIds } from './catalog';
import { getActiveBvRate } from './package-config';
import { REPURCHASE_LEVEL_RATES } from './mlm-constants';
import { isActivated } from './activation';
import { appendCompanyLedger } from './company-ledger';
import { recordWalletTransaction, repurchaseCommissionEntry } from './wallet-transactions';

const round2 = (v: number) => Math.round(v * 100) / 100;
const roundBv = (v: number) => Math.round(v * 1e6) / 1e6;

/** Re-prices a repurchase cart from the catalog (the client is untrusted): price = the products' own prices, BV = the products' BV. */
export async function buildRepurchaseQuote(items: { id: string; qty: number }[]) {
  if (!Array.isArray(items) || !items.length || items.length > 100) throw new Error('Add products to your cart first.');
  const wanted = items.map((i) => ({ id: String(i.id || ''), qty: Number(i.qty) }));
  if (wanted.some((i) => !i.id || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > 20)) throw new Error('Invalid product selection.');
  const byId = new Map((await getProductsByIds(wanted.map((i) => i.id))).map((p) => [p.id, p]));
  const lines = wanted.map((i) => {
    const p = byId.get(i.id);
    if (!p || !p.inStock) throw new Error('A product in your cart is no longer available.');
    if (p.maxOrderQty && i.qty > p.maxOrderQty) throw new Error(`${p.name}: maximum ${p.maxOrderQty} per order.`);
    return { id: p.id, name: p.name, qty: i.qty, bv: p.bv, price: p.price };
  });
  const totalBv = lines.reduce((sum, l) => sum + l.qty * l.bv, 0);
  if (totalBv <= 0) throw new Error('These products carry no BV, so there is nothing to repurchase.');
  const subtotal = round2(lines.reduce((sum, l) => sum + l.qty * l.price, 0));
  return { lines, totalBv, subtotal };
}

/**
 * Pays the 10-level repurchase commission (brochure page 29) up the SPONSOR line of the buyer: Level 1 = direct sponsor 20%,
 * L2 10%, L3 7%, L4 5%, L5 4%, L6-10 3% of the repurchase BV, credited to each sponsor's BV wallet. A sponsor who is not activated
 * earns nothing for their level. Idempotent per (order, level). Call inside the verification transaction.
 */
export async function creditRepurchaseCommissions({ db, session, buyerId, orderId, bv, now }: { db: Db; session: ClientSession; buyerId: string; orderId: string; bv: number; now: Date }) {
  const rate = Number((await getActiveBvRate()).rate);
  const distributors = db.collection<any>('distributors');
  const paid: { beneficiaryId: string; level: number; bv: number; amountInr: number }[] = [];
  const seen = new Set([buyerId]);
  let node = await distributors.findOne({ uid: buyerId }, { session });
  for (let level = 1; level <= REPURCHASE_LEVEL_RATES.length; level++) {
    const sponsorId = node?.sponsorId;
    if (!sponsorId || seen.has(sponsorId)) break; // top of the line (or a loop in the data)
    seen.add(sponsorId);
    const sponsor = await distributors.findOne({ uid: sponsorId }, { session });
    if (!sponsor) break;
    node = sponsor;
    if (!isActivated(sponsor)) continue;
    const commissionKey = `${orderId}:repurchase:L${level}`;
    if (await db.collection('commissions').findOne({ commissionKey }, { session })) continue;
    const commissionRate = REPURCHASE_LEVEL_RATES[level - 1];
    const commissionBv = roundBv(bv * commissionRate);
    const amountInr = round2(commissionBv * rate);
    await distributors.updateOne({ uid: sponsorId }, { $inc: { commissionBvBalance: commissionBv, repurchaseIncome: amountInr }, $set: { updatedAt: now } }, { session });
    await db.collection('commissions').insertOne({ commissionKey, commissionType: 'repurchase', level, beneficiaryId: sponsorId, sourceUserId: buyerId, paymentOrderId: orderId, purchaseBv: bv, bv: commissionBv, bvAmount: commissionBv, commissionRate, rateAtEarn: rate, commissionAmount: amountInr, status: 'credited', createdAt: now }, { session });
    await recordWalletTransaction(repurchaseCommissionEntry({ beneficiaryId: sponsorId, buyerId, commissionKey, level, bv: commissionBv, rate, amountInr, orderId, at: now }), session);
    await appendCompanyLedger({ entryType: 'commission_payout', direction: 'debit', amount: amountInr, referenceCollection: 'commissions', referenceId: commissionKey, userId: sponsorId, bv: commissionBv, description: `Repurchase commission level ${level}` }, session);
    paid.push({ beneficiaryId: sponsorId, level, bv: commissionBv, amountInr });
  }
  return paid;
}

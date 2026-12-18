import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';
import { runPayouts, slotIdFor, SLOT_PATTERN, nextPayoutAt } from '@/lib/payout-run';

export const runtime = 'nodejs';
export const maxDuration = 300;
const fail = (e: any) => NextResponse.json({ error: e?.message || 'Request failed.' }, { status: /Authentication/.test(e?.message || '') ? 401 : /Administrator/.test(e?.message || '') ? 403 : 400 });
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Recent payout runs, member search (name, username, phone, UPI, referral code) and one member's full payout history. */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const q = request.nextUrl.searchParams;
    const dists = await collection<any>('distributors');
    const search = (q.get('q') || '').trim();
    if (search) {
      const rx = { $regex: escape(search), $options: 'i' };
      const data = await dists.find({ rank: { $ne: 'Admin' }, $or: [{ name: rx }, { username: rx }, { phone: rx }, { payoutUpi: rx }, { leftReferralCode: rx }, { rightReferralCode: rx }, { uid: search }] }, { projection: { uid: 1, name: 1, username: 1, phone: 1, payoutUpi: 1, packageId: 1 } }).limit(20).toArray();
      return NextResponse.json({ data });
    }
    const uid = q.get('member');
    if (uid) {
      const m = await dists.findOne({ uid });
      if (!m) throw new Error('Member not found.');
      const commissions = await (await collection<any>('commissions')).find({ beneficiaryId: uid }).toArray();
      const earned: Record<string, number> = {};
      for (const c of commissions) earned[c.commissionType] = (earned[c.commissionType] || 0) + Number(c.bvAmount ?? c.bv ?? 0);
      const payouts = await (await collection<any>('withdrawals')).find({ userId: uid, auto: true }).sort({ createdAt: -1 }).limit(50).toArray();
      const sum = (k: string) => payouts.reduce((s: number, p: any) => s + Number(p[k] || 0), 0);
      const pkg = m.packageId ? await (await collection<any>('packages')).findOne({ id: m.packageId }) : null;
      const [directs, activeDirects] = await Promise.all([dists.countDocuments({ sponsorId: uid }), dists.countDocuments({ sponsorId: uid, activatedAt: { $ne: null } })]);
      return NextResponse.json({ data: {
        member: { uid, name: m.name, username: m.username || null, phone: m.phone || null, payoutUpi: m.payoutUpi || null, planId: m.packageId || null, activated: Boolean(m.activatedAt || m.packageId), kycStatus: m.kycStatus, leftReferralCode: m.leftReferralCode, rightReferralCode: m.rightReferralCode, heldBv: Number(m.commissionBvBalance || 0) },
        cappingInr: pkg?.cappingInr ?? null,
        team: { left: m.leftCount || 0, right: m.rightCount || 0, leftBv: m.leftBV || 0, rightBv: m.rightBV || 0, directs, activeDirects },
        earnedBv: earned, totalEarnedBv: round2(Object.values(earned).reduce((a, b) => a + b, 0)),
        totals: { paidBv: round2(sum('paidBv')), sentInr: round2(sum('amount')), cappedBv: round2(sum('forfeitBv')), cappedInr: round2(sum('forfeitInr')), payouts: payouts.length },
        payouts: payouts.map((p: any) => ({ id: String(p._id), runId: p.runId, status: p.status, earnedBv: p.earnedBv, paidBv: p.paidBv, forfeitBv: p.forfeitBv, forfeitInr: p.forfeitInr, grossInr: p.grossInr, feesInr: p.feesInr, sendInr: p.amount, upi: p.accountDetails?.upi, createdAt: p.createdAt })),
      } });
    }
    const runs = await (await collection<any>('payoutRuns')).find({}).sort({ _id: -1 }).limit(10).toArray();
    return NextResponse.json({ data: runs.map((r: any, i: number) => (i < 2 ? r : { ...r, lines: undefined })), currentSlot: slotIdFor(), nextPayoutAt: nextPayoutAt() });
  } catch (e) { return fail(e); }
}

/** "Run now" / catch up a missed slot. Idempotent: a slot that already ran pays nobody twice. */
export async function POST(request: NextRequest) {
  try {
    await requireAdmin(request);
    const body = await request.json().catch(() => ({}));
    const slotId = body.slotId ? String(body.slotId) : slotIdFor();
    if (!SLOT_PATTERN.test(slotId)) throw new Error('Slot must look like 2026-12-18T12 or 2026-12-19T00.');
    const result = await runPayouts(slotId);
    return NextResponse.json({ slotId, alreadyRun: Boolean((result as any).alreadyRun), busy: Boolean((result as any).busy), totals: (result as any).run?.totals });
  } catch (e) { return fail(e); }
}

// One-time recalculation of the matching bonus under the volume-matching rule (whole upline, N levels).
// Dry run (default, writes nothing):  node --env-file=.env --import tsx scripts/recalc-matching.mts
// Apply (credits money, run once):    node --env-file=.env --import tsx scripts/recalc-matching.mts --apply
// For every member: left/right volume = BV of members below within N levels; entitled = min(left, right) matched on each side;
// already paid = matched volume of their earlier matching commissions; the difference is credited as one commission and the
// member's counters (matchLeftBv, matchRightBv, matchedBv) are set. Safe to run again: a second run finds nothing to pay.
const load = async (path: string): Promise<any> => { const m: any = await import(path); return m.default ?? m; };
const { getMongoClient, getMongoDb } = await load('../src/lib/mongodb.ts');
const { getMatchingLevels, getMatchingRate, creditMatching } = await load('../src/lib/matching.ts');
const { getActiveBvRate } = await load('../src/lib/package-config.ts');

const apply = process.argv.includes('--apply');
const db = await getMongoDb();
const levels = await getMatchingLevels(), matchingRate = await getMatchingRate(), rateAtEarn = Number((await getActiveBvRate()).rate);
const members: any[] = await db.collection('distributors').find({}).toArray();
const byId = new Map(members.map(m => [m.uid, m]));
const bvOf = (m: any) => (m.activatedAt || m.packageId) && m.packageId !== 'admin' ? Number(m.bvBalance || 0) : 0;

function legVolume(root: any, side: 'left' | 'right') {
  let total = 0, frontier = [byId.get(root[`${side}ChildId`])].filter(Boolean);
  for (let depth = 1; depth <= levels && frontier.length; depth++) {
    const next: any[] = [];
    for (const m of frontier) { total += bvOf(m); for (const k of ['leftChildId', 'rightChildId']) if (m[k] && byId.get(m[k])) next.push(byId.get(m[k])); }
    frontier = next;
  }
  return total;
}

const paidRows = await db.collection('commissions').aggregate([{ $match: { commissionType: 'matching' } }, { $group: { _id: '$beneficiaryId', matched: { $sum: '$matchedLeftBv' } } }]).toArray();
const paid = new Map(paidRows.map((r: any) => [r._id, Number(r.matched || 0)]));

const rows = members.map(m => {
  const left = legVolume(m, 'left'), right = legVolume(m, 'right'), entitled = Math.min(left, right), already = paid.get(m.uid) || 0;
  return { m, left, right, entitled, already, fresh: Math.max(0, entitled - already) };
});
console.log(`levels=${levels} rate=${matchingRate} mode=${apply ? 'APPLY' : 'DRY RUN'}`);
console.table(rows.filter(r => r.left || r.right || r.already).map(r => ({ member: r.m.username || r.m.name, uid: r.m.uid.slice(0, 8), left: r.left, right: r.right, alreadyMatched: r.already, newMatched: r.fresh, payBv: r.fresh * 2 * matchingRate, payInr: r.fresh * 2 * matchingRate * rateAtEarn })));

if (apply) {
  const client = await getMongoClient();
  for (const r of rows) {
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        await db.collection('distributors').updateOne({ uid: r.m.uid }, { $set: { matchLeftBv: r.left, matchRightBv: r.right, matchedBv: Math.max(r.entitled, r.already) } }, { session });
        if (r.fresh > 0) await creditMatching({ db, session, uid: r.m.uid, fresh: r.fresh, matched: r.entitled, commissionKey: `matching-recalc:${r.m.uid}`, level: null, sourceUserIds: [], matchingRate, rateAtEarn, now: new Date() });
      });
    } finally { await session.endSession(); }
  }
  console.log('Applied.');
}
process.exit(0);

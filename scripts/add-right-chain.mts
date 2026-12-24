// Adds a list of free (not activated) members as one chain down the RIGHT side: each is sponsor + parent of the next.
// Dry run (default):  node --env-file=.env --import tsx scripts/add-right-chain.mts
// Apply:              node --env-file=.env --import tsx scripts/add-right-chain.mts --apply
// Mirrors the admin-added path of src/app/api/network/provision/route.ts (BV 0, so no matching or commission is created).
import { randomBytes } from 'node:crypto';
const load = async (path: string): Promise<any> => { const m: any = await import(path); return m.default ?? m; };
const { getMongoClient, getMongoDb } = await load('../src/lib/mongodb.ts');
const { hashPassword, verifyPassword } = await load('../src/lib/password-hash.ts');

const START_UNDER = 'babu2124'; // username of the last member of the existing right chain
const SUFFIX = '1225';
// [name, username (no suffix part for duplicates handled by explicit extra)]
const LIST: [string, string][] = [
  ['Ramesh Chand Meena', 'ramesh1225'], ['Jagdish Prasad Meena', 'jagdish1225'], ['Banwari Meena', 'banwari1225'], ['Girraj Prasad Meena', 'girraj1225'],
  ['Kishan Lal Meena', 'kishan1225'], ['Babu Lal Saini', 'babu1225'], ['Ramesh Chand Meena', 'ramesh1225b'], ['Balkishan Sharma', 'balkishan1225'],
  ['Neha Sharma', 'neha1225'], ['Ajay Makwana', 'ajay1225'], ['Banwari Sharma', 'banwari1225b'], ['Bharat Lal', 'bharat1225'],
  ['Priyanka', 'priyanka1225'], ['Vijay Krishnapal', 'vijay1225'], ['Rajendra Sharma', 'rajendra1225'], ['Chhotelal Meena', 'chhotelal1225'],
  ['Dharampal', 'dharampal1225'], ['Ramgopal Meena', 'ramgopal1225'], ['Mukesh Chand', 'mukesh1225'], ['Dr Mahesh Mangal', 'mahesh1225'],
  ['Hemchand Meena', 'hemchand1225'], ['Hazari Lal', 'hazari1225'], ['Kamlesh Saini', 'kamlesh1225'], ['Jamna Nani', 'jamna1225'], ['Vivek Kumar Rana', 'vivek1225'],
];
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = (prefix: string) => `${prefix}-${Array.from(randomBytes(7), b => ALPHABET[b % ALPHABET.length]).join('')}`;

const apply = process.argv.includes('--apply');
const db = await getMongoDb();
const dist = db.collection('distributors');
let parent: any = await dist.findOne({ username: START_UNDER }) ?? await (async () => { const u: any = await db.collection('users').findOne({ username: START_UNDER }); return u ? dist.findOne({ uid: u.uid }) : null; })();
if (!parent) throw new Error(`${START_UNDER} not found`);
if (parent.rightChildId) throw new Error(`${START_UNDER}'s right slot is not open`);
const admin: any = await dist.findOne({ rank: 'Admin' });
if (!admin) throw new Error('Super Admin not found');
console.log(`${apply ? 'APPLY' : 'DRY RUN'}: ${LIST.length} members, first goes right of ${START_UNDER}`);

if (apply) {
  const client = await getMongoClient();
  for (const [name, username] of LIST) {
    if (await db.collection('users').findOne({ username })) { console.log('skip existing', username); continue; }
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        const par: any = await dist.findOne({ uid: parent.uid }, { session });
        if (par.rightChildId) throw new Error(`slot under ${par.username || par.name} is not open`);
        const uid = randomBytes(16).toString('hex'), now = new Date();
        const leftReferralCode = makeCode('SJAPL-L'), rightReferralCode = makeCode('SJAPL-R');
        const d = { uid, name, email: null, username, phone: null, phoneVerifiedBy: 'admin', leftReferralCode, rightReferralCode, sponsorId: par.uid, parentId: par.uid, position: 'right', leg: par.leg || 'right', treeRootId: par.uid, leftChildId: null, rightChildId: null, packageId: null, activatedAt: null, rank: 'Distributor', kycStatus: 'none', leftCount: 0, rightCount: 0, leftBV: 0, rightBV: 0, bvBalance: 0, commissionBvBalance: 0, convertedIncentiveBalance: 0, shoppingBalance: 0, status: 'active', registrationType: 'admin_added', enrollmentType: 'admin', addedBy: admin.uid, addedByRole: 'admin', createdAt: now };
        await dist.insertOne(d, { session });
        await db.collection('users').insertOne({ uid, email: null, username, name, passwordHash: hashPassword(username), role: 'user', createdAt: now, addedBy: admin.uid }, { session });
        await db.collection('referralCodes').insertMany([{ code: leftReferralCode, ownerId: uid, ownerName: name, ownerKycStatus: 'none', ownerRank: 'Distributor', treeRootId: par.uid, position: 'left' }, { code: rightReferralCode, ownerId: uid, ownerName: name, ownerKycStatus: 'none', ownerRank: 'Distributor', treeRootId: par.uid, position: 'right' }], { session });
        await dist.updateOne({ uid: par.uid }, { $set: { rightChildId: uid }, $inc: { rightCount: 1 } }, { session });
        let node: any = par;
        while (node?.parentId && node.position) { await dist.updateOne({ uid: node.parentId }, { $inc: { [`${node.position}Count`]: 1 } }, { session }); node = await dist.findOne({ uid: node.parentId }, { session }); }
        parent = d;
      });
      const u: any = await db.collection('users').findOne({ username });
      if (!verifyPassword(username, u.passwordHash)) throw new Error(`password check failed for ${username}`);
      console.log('added', username);
    } finally { await session.endSession(); }
  }
} else LIST.forEach(([n, u], i) => console.log(i + 1, n, u));
process.exit(0);

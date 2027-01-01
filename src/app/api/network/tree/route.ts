import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, requireUser, errorStatus } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';

export const runtime = 'nodejs';

const MAX_NODES = 3000;
const PROJECTION = { _id: 0, uid: 1, name: 1, username: 1, rank: 1, packageId: 1, sponsorId: 1, parentId: 1, leg: 1, position: 1, leftChildId: 1, rightChildId: 1, leftCount: 1, rightCount: 1, leftBV: 1, rightBV: 1, kycStatus: 1, status: 1, activatedAt: 1 } as const;

// GET /api/network/tree?root=<uid>: the whole placement subtree below `root` in one call (display fields only).
// Admins may open any root; a member only themselves or someone inside their own downline.
export async function GET(request: NextRequest) {
  try {
    const session = await requireUser(request);
    const root = request.nextUrl.searchParams.get('root') || session.uid;
    const isAdmin = await requireAdmin(request).then(() => true, () => false);
    const store = await collection<any>('distributors');

    // Walk up from root to prove a member may see it (same loop as network/provision).
    let up = await store.findOne({ uid: root }, { projection: PROJECTION });
    if (!up) return NextResponse.json({ error: 'Member not found.' }, { status: 404 });
    let allowed = isAdmin || root === session.uid;
    for (let hops = 0; !allowed && up && hops < 5000; hops++) {
      if (up.uid === session.uid) allowed = true;
      else up = up.parentId ? await store.findOne({ uid: up.parentId }, { projection: PROJECTION }) : null;
    }
    if (!allowed) return NextResponse.json({ error: 'That member is not in your downline.' }, { status: 403 });

    const nodes: any[] = [];
    let level = await store.find({ uid: root }, { projection: PROJECTION }).toArray();
    let truncated = false;
    while (level.length) {
      if (nodes.length + level.length > MAX_NODES) { level = level.slice(0, MAX_NODES - nodes.length); truncated = true; }
      nodes.push(...level);
      if (truncated) break;
      const kids = level.flatMap((n: any) => [n.leftChildId, n.rightChildId]).filter(Boolean);
      level = kids.length ? await store.find({ uid: { $in: kids } }, { projection: PROJECTION }).toArray() : [];
    }
    return NextResponse.json({ nodes, truncated }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error: any) { return NextResponse.json({ error: error?.message || 'Unavailable.' }, { status: errorStatus(error?.message, 500) }); }
}

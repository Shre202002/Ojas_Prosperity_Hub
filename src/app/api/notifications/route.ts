import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/server-auth';
import { collection } from '@/lib/mongodb';

export const runtime = 'nodejs';
const fail = (error: any) => NextResponse.json({ error: error?.message || 'Notifications unavailable.' }, { status: /Authentication/.test(error?.message || '') ? 401 : 400 });

export async function GET(request: NextRequest) {
  try {
    const session = await requireUser(request);
    const store = await collection<any>('notifications');
    const [items, unread] = await Promise.all([store.find({ userId: session.uid }).sort({ createdAt: -1 }).limit(20).toArray(), store.countDocuments({ userId: session.uid, read: false })]);
    return NextResponse.json({ data: items.map((n: any) => ({ id: String(n._id), type: n.type, title: n.title, body: n.body, link: n.link, read: n.read, createdAt: n.createdAt })), unread }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return fail(error); }
}

/** Marks every notification of the caller as read. */
export async function POST(request: NextRequest) {
  try {
    const session = await requireUser(request);
    await (await collection<any>('notifications')).updateMany({ userId: session.uid, read: false }, { $set: { read: true } });
    return NextResponse.json({ success: true });
  } catch (error) { return fail(error); }
}

import { NextRequest, NextResponse, after } from 'next/server';
import { randomBytes } from 'crypto';
import { collection } from '@/lib/mongodb';
import { hashPassword as hash, verifyPassword as valid } from '@/lib/password-hash';
import { isValidUsername, normalizeUsername } from '@/lib/username';
import { maybeRunDuePayouts } from '@/lib/payout-run';

export const runtime = 'nodejs';
const superAdminEmail = () => String(process.env.SUPER_ADMIN_EMAIL || process.env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
async function sessionUser(request: NextRequest) { const token = request.headers.get('authorization')?.replace(/^Bearer /, ''); return token ? (await collection<any>('sessions')).findOne({ token, expiresAt: { $gt: new Date() } }) : null; }
const publicUser = (u: any) => ({ uid: u.uid, email: u.email || null, username: u.username || null, displayName: u.displayName ?? u.name, role: u.role });
export async function GET(request: NextRequest) { const session = await sessionUser(request); if (session) after(() => maybeRunDuePayouts()); return session ? NextResponse.json({ user: publicUser(session) }) : NextResponse.json({ error: 'Authentication required.' }, { status: 401 }); }
export async function POST(request: NextRequest) {
  try {
    const { mode, email: rawEmail, username: rawUsername, identifier: rawIdentifier, password, name } = await request.json();
    if (String(password || '').length < 6) throw new Error('Password must be at least 6 characters.');
    const users = await collection<any>('users');
    let user: any;
    if (mode === 'register') {
      const username = normalizeUsername(rawUsername), email = String(rawEmail || '').trim().toLowerCase();
      if (username) {
        if (!isValidUsername(username)) throw new Error('Username must be 3-20 characters: letters, numbers, _ or . and start with a letter.');
        if (await users.findOne({ username })) throw new Error('This username is already taken.');
      } else if (!email) throw new Error('A username is required.');
      else if (await users.findOne({ email })) throw new Error('Email is already registered.');
      user = { uid: randomBytes(16).toString('hex'), email: email || null, ...(username ? { username } : {}), name: name || username || email.split('@')[0], passwordHash: hash(password), role: email && email === superAdminEmail() ? 'admin' : 'user', createdAt: new Date() };
      await users.insertOne(user);
    } else {
      const id = String(rawIdentifier ?? rawEmail ?? '').trim().toLowerCase();
      // Brute-force guard: 8 wrong passwords for one login, or 40 from one IP address, within 15 minutes lock it for the rest of that window.
      const tries = await collection<any>('loginFailures'); const WINDOW = 15 * 60_000;
      const ipKey = `ip:${(request.headers.get('x-forwarded-for') || 'local').split(',')[0].trim()}`;
      const limits: [string, number][] = [[id, 8], [ipKey, 40]];
      const records = await Promise.all(limits.map(([key]) => tries.findOne({ _id: key as any })));
      limits.forEach(([, max], i) => { const r = records[i]; if (r && r.count >= max && Date.now() - r.firstAt.getTime() < WINDOW) throw new Error('Too many wrong passwords. Try again in 15 minutes.'); });
      user = id ? await users.findOne(id.includes('@') ? { email: id } : { username: id }) : null;
      if (!user || !valid(password, user.passwordHash)) {
        await Promise.all(limits.map(([key], i) => { const r = records[i]; return r && Date.now() - r.firstAt.getTime() < WINDOW ? tries.updateOne({ _id: key as any }, { $inc: { count: 1 } }) : tries.updateOne({ _id: key as any }, { $set: { count: 1, firstAt: new Date() } }, { upsert: true }); }));
        throw new Error('Invalid username or password.');
      }
      if (records[0]) await tries.deleteOne({ _id: id as any });
    }
    const token = randomBytes(32).toString('hex');
    await (await collection('sessions')).insertOne({ token, uid: user.uid, email: user.email || null, username: user.username || null, displayName: user.name, role: user.role, expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30) });
    return NextResponse.json({ token, user: publicUser({ ...user, displayName: user.name }) });
  } catch (error: any) { return NextResponse.json({ error: error.message || 'Authentication failed.' }, { status: 400 }); }
}
export async function DELETE(request: NextRequest) { const token = request.headers.get('authorization')?.replace(/^Bearer /, ''); if (token) await (await collection('sessions')).deleteOne({ token }); return NextResponse.json({ success: true }); }

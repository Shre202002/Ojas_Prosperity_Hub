import { NextRequest, NextResponse } from 'next/server';
import { collection } from '@/lib/mongodb';
import { isValidUsername, normalizeUsername } from '@/lib/username';

export const runtime = 'nodejs';

/** Live availability check for the register page and the Add member popup. */
export async function GET(request: NextRequest) {
  const username = normalizeUsername(new URL(request.url).searchParams.get('u'));
  if (!isValidUsername(username)) return NextResponse.json({ status: 'invalid' });
  const user = await (await collection<any>('users')).findOne({ username }, { projection: { uid: 1 } });
  return NextResponse.json({ status: user ? 'taken' : 'available' });
}

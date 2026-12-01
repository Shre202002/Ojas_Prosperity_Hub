import { collection } from './mongodb';

export type NotificationInput = { type: string; title: string; body: string; link?: string };

/** In-app notification for one member. Never throws: a notification problem must not undo money that already moved. */
export async function notify(userId: string, input: NotificationInput) {
  try {
    await (await collection<any>('notifications')).insertOne({ userId, ...input, link: input.link || '', read: false, createdAt: new Date() });
  } catch (error) { console.error('[notify] failed', error); }
}

/** Tells every admin account (e.g. a new transfer request to process). */
export async function notifyAdmins(input: NotificationInput) {
  try {
    const admins = await (await collection<any>('users')).find({ role: 'admin' }, { projection: { uid: 1 } }).toArray();
    if (!admins.length) return;
    await (await collection<any>('notifications')).insertMany(admins.map((a: any) => ({ userId: a.uid, ...input, link: input.link || '', read: false, createdAt: new Date() })));
  } catch (error) { console.error('[notifyAdmins] failed', error); }
}

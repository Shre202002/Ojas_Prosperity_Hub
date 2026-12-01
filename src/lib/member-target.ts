import { collection } from './mongodb';

/** Who an action is for: the caller, or a member the caller added directly (the adder pays and uploads documents on their behalf). */
export async function resolveTarget(callerUid: string, memberId?: unknown) {
  const id = typeof memberId === 'string' ? memberId : '';
  if (!id || id === callerUid) return callerUid;
  const member = await (await collection<any>('distributors')).findOne({ uid: id, addedBy: callerUid });
  if (!member) throw new Error('You can only act for members you added.');
  return id;
}

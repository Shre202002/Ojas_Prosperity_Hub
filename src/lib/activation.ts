/** A member is activated once their plan is paid and documents are in (`activatedAt`); members created before free signup have a `packageId` and count as activated. Admins always do. */
export const isActivated = (d: any) => Boolean(d && (d.rank === 'Admin' || d.activatedAt || d.packageId));

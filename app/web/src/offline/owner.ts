/** Whose writes the queue may send: the user signed in now (null: no one, or not known yet). */
let owner: string | null = null;
let waiting: (() => void)[] = [];

/** The AuthProvider says who is signed in. Writes held for want of anyone go on from here. */
export function setQueueOwner(userId: string | null) {
  owner = userId;
  if (userId === null) return;
  const held = waiting;
  waiting = [];
  held.forEach((resume) => resume());
}

export function getQueueOwner(): string | null {
  return owner;
}

/** Resolves once someone is signed in: at once if someone is. */
export async function signedInOwner(): Promise<string> {
  while (owner === null) await new Promise<void>((resume) => waiting.push(resume));
  return owner;
}

/** Whether someone other than `userId` made it. One that doesn't say who made it is not another's. */
export function madeByAnother(item: { userId?: string | null }, userId: string): boolean {
  return !!item.userId && item.userId !== userId;
}

/** Whether it was made by someone other than the user signed in now, who must never see it. */
export function isAnothers(item: { userId?: string | null }): boolean {
  return owner !== null && madeByAnother(item, owner);
}

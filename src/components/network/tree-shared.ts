import { createContext, useContext } from 'react';
import { isActivated } from '@/lib/activation';
import { NO_PLAN_COLOR, planTier } from '@/lib/plan-colors';
import { pairsOf, rankOf } from '@/lib/ranks';
import { Crown, Link2, ShieldCheck } from 'lucide-react';

/** Display fields returned by GET /api/network/tree. */
export type TreeMember = {
  uid: string; name: string; username?: string; rank?: string; packageId?: string | null; sponsorId?: string | null; parentId?: string | null;
  leg?: 'left' | 'right'; position?: 'left' | 'right'; leftChildId?: string | null; rightChildId?: string | null;
  leftCount?: number; rightCount?: number; leftBV?: number; rightBV?: number; kycStatus?: string; status?: string; activatedAt?: unknown;
};

export type JoinCodes = { left?: string; right?: string };

export type Source = 'admin' | 'member' | 'root';
export const SOURCE: Record<Source, { label: string; legend: string; color: string; icon: typeof Crown }> = {
  admin: { label: 'Admin link', legend: 'Added via Admin link', color: 'var(--tree-admin)', icon: Crown },
  member: { label: 'Member link', legend: "Added via a member's referral link", color: 'var(--tree-member)', icon: Link2 },
  root: { label: 'Root', legend: 'Root / Admin', color: 'var(--tree-root)', icon: ShieldCheck },
};

export type TreeCtxValue = {
  nodes: Map<string, TreeMember>;
  prices: Map<string, number>;
  expanded: Set<string>;
  toggle: (uid: string) => void;
  focusId: string;
  focus: (uid: string) => void;
  highlight: string | null;
  compact: boolean;
  unrestricted?: boolean;
  joinCodes?: JoinCodes;
  addSlot: ((parentUid: string, parentName: string, side: 'left' | 'right') => void) | null;
  copyJoinLink: (node: TreeMember, code: string) => void;
};

export const TreeCtx = createContext<TreeCtxValue>(null as unknown as TreeCtxValue);
export const useTree = () => useContext(TreeCtx);

/** Everything a card or row needs to draw one member: colour, source badge, plan tier, rank, flags. */
export function describe(node: TreeMember, ctx: TreeCtxValue) {
  const sponsor = node.sponsorId ? ctx.nodes.get(node.sponsorId) : undefined;
  const source: Source = !node.sponsorId || node.rank === 'Admin' ? 'root' : sponsor?.rank === 'Admin' ? 'admin' : 'member';
  const activated = isActivated(node);
  const planPrice = node.packageId ? ctx.prices.get(node.packageId) : undefined;
  const tier = activated && node.rank !== 'Admin' && planPrice !== undefined ? planTier(planPrice) : null;
  const color = !activated ? '#dc2626' : node.rank === 'Admin' ? SOURCE.root.color : tier ? tier.color : NO_PLAN_COLOR;
  return {
    source, sponsor, activated, planPrice, tier, color,
    meta: { ...SOURCE[source], color },
    nodeRank: node.rank === 'Admin' ? null : rankOf(pairsOf(node.leftBV, node.rightBV)),
    spillover: Boolean(node.sponsorId && node.parentId && node.sponsorId !== node.parentId),
    downline: Number(node.leftCount || 0) + Number(node.rightCount || 0),
    hasChildren: Boolean(node.leftChildId || node.rightChildId),
    kyc: String(node.kycStatus || 'none'),
    joinCode: node.leg === 'left' ? ctx.joinCodes?.left : node.leg === 'right' ? ctx.joinCodes?.right : undefined,
  };
}

export const KYC_DOT: Record<string, string> = { verified: 'bg-emerald-500', rejected: 'bg-red-500' };

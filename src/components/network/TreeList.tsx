'use client';

import { ChevronDown, ChevronRight, Crosshair, PlusCircle, Shuffle, UserPlus } from 'lucide-react';
import { UserAvatar } from '@/components/UserAvatar';
import { cn } from '@/lib/utils';
import { KYC_DOT, describe, useTree } from './tree-shared';

const INDENT = 18;

function Row({ id, depth, side }: { id: string; depth: number; side?: 'left' | 'right' }) {
  const ctx = useTree();
  const node = ctx.nodes.get(id);
  if (!node) return null;
  const d = describe(node, ctx);
  const open = ctx.expanded.has(id) && d.hasChildren;
  const sideBadge = side ?? node.position;

  return (
    <li>
      <div
        id={`tn-${id}`}
        className={cn('flex items-center gap-2 rounded-xl border bg-card py-1.5 pr-2 shadow-sm', !d.activated && 'border-red-300 bg-red-50 dark:bg-red-950/30', ctx.highlight === id && 'gt-flash')}
        style={{ marginLeft: depth * INDENT, borderLeft: `4px solid ${d.color}` }}
      >
        <button
          onClick={() => d.hasChildren && ctx.toggle(id)}
          disabled={!d.hasChildren}
          aria-expanded={open}
          aria-label={open ? 'Collapse downline' : 'Expand downline'}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted disabled:opacity-20"
        >
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
        <UserAvatar seed={node.uid} className="h-7 w-7 shrink-0" style={{ boxShadow: `0 0 0 2px ${d.color}` }} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-tight" title={node.name}>{node.name}</p>
          <div className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
            {sideBadge && <span className="rounded bg-muted px-1 font-semibold uppercase">{sideBadge === 'left' ? 'L' : 'R'}</span>}
            {d.tier && <span className="rounded-full px-1.5 py-px font-semibold text-white" style={{ background: d.tier.color }}>₹{Number(d.planPrice).toLocaleString('en-IN')}</span>}
            {!d.activated && <span className="rounded-full bg-red-600 px-1.5 py-px font-semibold text-white">Not activated</span>}
            {d.spillover && <span title="Placed below a different member than the sponsor"><Shuffle className="inline h-3 w-3" /></span>}
            <span>{d.nodeRank ? d.nodeRank.name : node.rank}</span>
          </div>
        </div>
        <div className="hidden shrink-0 text-center font-mono-data text-[11px] sm:block" title="Left / Right / Team">
          <span className="font-bold">{node.leftCount || 0}</span> · <span className="font-bold">{node.rightCount || 0}</span> · <span className="font-bold">{d.downline}</span>
        </div>
        <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', KYC_DOT[d.kyc] || 'bg-amber-500')} title={`KYC: ${d.kyc}`} />
        {d.joinCode && (
          <button onClick={() => ctx.copyJoinLink(node, d.joinCode!)} title={`Copy ${node.leg} join link`} aria-label="Copy join link" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border hover:bg-muted"><UserPlus className="h-3.5 w-3.5" /></button>
        )}
        {d.hasChildren && id !== ctx.focusId && (
          <button onClick={() => ctx.focus(id)} title="Show only this member's team" aria-label="Focus on this member" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border hover:bg-muted"><Crosshair className="h-3.5 w-3.5" /></button>
        )}
      </div>
      {open && (
        <ul className="mt-1 space-y-1">
          {(['left', 'right'] as const).map((s) => {
            const child = s === 'left' ? node.leftChildId : node.rightChildId;
            return child ? <Row key={s} id={child} depth={depth + 1} side={s} /> : ctx.addSlot ? <OpenSlot key={s} depth={depth + 1} side={s} parentUid={node.uid} parentName={node.name} /> : null;
          })}
        </ul>
      )}
    </li>
  );
}

function OpenSlot({ depth, side, parentUid, parentName }: { depth: number; side: 'left' | 'right'; parentUid: string; parentName: string }) {
  const { addSlot } = useTree();
  return (
    <li style={{ marginLeft: depth * INDENT }}>
      <button onClick={() => addSlot?.(parentUid, parentName, side)} className="flex w-full items-center gap-2 rounded-xl border-2 border-dashed bg-muted/40 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground hover:border-primary hover:text-primary">
        <PlusCircle className="h-4 w-4 text-primary" />Add {side} member
      </button>
    </li>
  );
}

/** Indented outline of the tree below `rootId`; only expanded branches are rendered. */
export function TreeList({ rootId }: { rootId: string }) {
  return <ul className="min-w-[20rem] space-y-1"><Row id={rootId} depth={0} /></ul>;
}

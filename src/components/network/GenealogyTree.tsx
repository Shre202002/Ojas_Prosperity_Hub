'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { apiRequest } from '@/lib/app-auth';
import { useToast } from '@/hooks/use-toast';
import { UserAvatar } from '@/components/UserAvatar';
import { UserPlus, ChevronDown, ChevronUp, PlusCircle, Shuffle, ShieldCheck, Crosshair, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { isActivated } from '@/lib/activation';
import { PLAN_TIERS, NO_PLAN_COLOR } from '@/lib/plan-colors';
import { AddMemberDialog, type OpenSlot } from './AddMemberDialog';
import { TreeSkeleton } from './TreeSkeleton';
import { TreeToolbar } from './TreeToolbar';
import { TreeList } from './TreeList';
import { KYC_DOT, SOURCE, TreeCtx, describe, useTree, type JoinCodes, type TreeMember } from './tree-shared';

// Active plans (id -> rupee price), fetched once per page; used to colour each card by the plan the member bought.
let planPrices: Promise<Map<string, number>> | null = null;
function loadPlanPrices() {
  planPrices ??= fetch('/api/packages').then((r) => r.json()).then((r) => new Map<string, number>((r.data || []).map((p: any) => [p.id, Number(p.price)]))).catch(() => { planPrices = null; return new Map<string, number>(); });
  return planPrices;
}
function usePlanPrices() {
  const [prices, setPrices] = useState<Map<string, number>>(new Map());
  useEffect(() => { let live = true; loadPlanPrices().then((m) => { if (live) setPrices(m); }); return () => { live = false; }; }, []);
  return prices;
}

export function TreeLegend({ className }: { className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-5 gap-y-2 text-xs', className)} aria-label="Tree colour legend">
      <span className="flex items-center gap-2 font-medium"><i className="h-3 w-3 rounded-full" style={{ background: SOURCE.root.color }} />{SOURCE.root.legend}</span>
      {PLAN_TIERS.map((t) => <span key={t.key} className="flex items-center gap-2 font-medium"><i className="h-3 w-3 rounded-full" style={{ background: t.color }} />{t.label}</span>)}
      <span className="flex items-center gap-2 font-medium"><i className="h-3 w-3 rounded-full" style={{ background: NO_PLAN_COLOR }} />Active, no plan</span>
      <span className="flex items-center gap-2 font-medium text-red-600"><i className="h-3 w-3 rounded-full bg-red-500" />Registered, not activated yet</span>
      <span className="flex items-center gap-2 font-medium text-muted-foreground"><Shuffle className="h-3.5 w-3.5" />Placed under a different member than the sponsor</span>
    </div>
  );
}

function TreeNode({ id }: { id: string }) {
  const ctx = useTree();
  const node = ctx.nodes.get(id);
  if (!node) return null;
  const d = describe(node, ctx);
  const open = ctx.expanded.has(id);
  const style = { '--tree-line': `color-mix(in srgb, ${d.color} 70%, transparent)`, '--gt-glow': d.color } as CSSProperties;
  const { compact } = ctx;
  const canFocus = d.hasChildren && id !== ctx.focusId;

  return (
    <li style={style}>
      <div
        id={`tn-${id}`}
        className={cn('gt-card relative overflow-hidden rounded-2xl border bg-card shadow-sm', compact ? 'w-32 sm:w-36' : 'w-48 sm:w-56', node.status === 'inactive' && 'opacity-60', !d.activated && 'border-red-400 bg-red-50 dark:bg-red-950/30', ctx.highlight === id && 'gt-flash')}
        style={{ borderColor: `color-mix(in srgb, ${d.color} 45%, transparent)` }}
      >
        <div className="h-1.5 w-full" style={{ background: d.color }} />
        {ctx.unrestricted && !compact && <ShieldCheck className="absolute right-2 top-3 h-3 w-3 text-primary opacity-40" aria-hidden />}
        <div className={cn(compact ? 'space-y-1.5 p-2' : 'space-y-2.5 p-3.5')}>
          <div className="flex items-center gap-2">
            <UserAvatar seed={node.uid} className={compact ? 'h-7 w-7' : 'h-9 w-9'} style={{ boxShadow: `0 0 0 2px ${d.color}` }} />
            <div className="min-w-0 flex-1">
              <p className={cn('truncate font-semibold leading-tight', compact ? 'text-[11px]' : 'text-[13px]')} title={node.name}>{node.name}</p>
              {!compact && (
                <p className="truncate text-[10px] text-muted-foreground">
                  {d.nodeRank ? d.nodeRank.name : d.source === 'member' && d.sponsor?.name ? `Sponsor: ${d.sponsor.name}` : node.rank}
                </p>
              )}
            </div>
            <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', KYC_DOT[d.kyc] || 'bg-amber-500')} title={`KYC: ${d.kyc}`} aria-label={`KYC ${d.kyc}`} />
          </div>

          {compact ? (
            <div className="flex items-center justify-between gap-1 text-[10px]">
              {d.tier ? <span className="rounded-full px-1.5 py-px font-semibold text-white" style={{ background: d.tier.color }}>₹{Number(d.planPrice).toLocaleString('en-IN')}</span> : !d.activated ? <span className="rounded-full bg-red-600 px-1.5 py-px font-semibold text-white">Not active</span> : <span />}
              <span className="font-mono-data font-bold" title="Left / Right">{node.leftCount || 0}·{node.rightCount || 0}</span>
              {d.spillover && <Shuffle className="h-3 w-3 text-muted-foreground" aria-label="Spillover" />}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: `color-mix(in srgb, ${d.color} 16%, transparent)`, color: d.color }}>
                  <d.meta.icon className="h-3 w-3" />{d.meta.label}
                </span>
                {d.tier && <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold text-white" style={{ background: d.tier.color }}>₹{Number(d.planPrice).toLocaleString('en-IN')} plan</span>}
                {!d.activated && <span className="inline-flex items-center rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white" title="Registered but has not bought a plan or uploaded documents">Not activated</span>}
                {d.spillover && <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground" title="Placed below a different member than the sponsor"><Shuffle className="h-3 w-3" />Spillover</span>}
              </div>
              <div className="grid grid-cols-3 divide-x rounded-xl bg-muted/60 py-1.5 text-center">
                {[{ l: 'Left', v: node.leftCount || 0 }, { l: 'Right', v: node.rightCount || 0 }, { l: 'Team', v: d.downline }].map((c) => (
                  <div key={c.l}><p className="text-[10px] font-medium uppercase text-muted-foreground">{c.l}</p><p className="font-mono-data text-xs font-bold">{c.v}</p></div>
                ))}
              </div>
            </>
          )}

          {(d.joinCode || d.hasChildren) && (
            <div className="flex items-center gap-1.5">
              {d.joinCode && (
                <button onClick={() => ctx.copyJoinLink(node, d.joinCode!)} className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border text-[10px] font-semibold uppercase tracking-wide transition-colors hover:bg-muted" title={`Copy ${node.leg} join link`} aria-label="Copy join link">
                  <UserPlus className="h-3.5 w-3.5" />{!compact && 'Join link'}
                </button>
              )}
              {canFocus && (
                <button onClick={() => ctx.focus(id)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors hover:bg-muted" title="Show only this member's team" aria-label="Focus on this member"><Crosshair className="h-3.5 w-3.5" /></button>
              )}
              {d.hasChildren && (
                <button onClick={() => ctx.toggle(id)} aria-expanded={open} aria-label={open ? 'Collapse downline' : 'Expand downline'} className="flex h-8 flex-1 items-center justify-center gap-1 rounded-lg text-[10px] font-semibold uppercase tracking-wide transition-colors" style={{ background: `color-mix(in srgb, ${d.color} 14%, transparent)`, color: d.color }}>
                  {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  {open ? 'Hide' : compact ? `+${d.downline || ''}` : `+${d.downline || ''} Show`}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {((open && d.hasChildren) || (!d.hasChildren && ctx.addSlot)) && (
        <ul>
          {node.leftChildId ? <TreeNode id={node.leftChildId} /> : <EmptyNode position="Left" onAdd={ctx.addSlot ? () => ctx.addSlot!(node.uid, node.name, 'left') : undefined} compact={compact} />}
          {node.rightChildId ? <TreeNode id={node.rightChildId} /> : <EmptyNode position="Right" onAdd={ctx.addSlot ? () => ctx.addSlot!(node.uid, node.name, 'right') : undefined} compact={compact} />}
        </ul>
      )}
    </li>
  );
}

function EmptyNode({ position, onAdd, compact }: { position: string; onAdd?: () => void; compact?: boolean }) {
  const cls = cn('flex items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/40 px-3 py-4 text-muted-foreground', compact ? 'w-24 px-2 py-3 sm:w-28' : 'w-32 sm:w-40');
  return (
    <li>
      {onAdd ? (
        <button type="button" onClick={onAdd} title={`Add a member to this ${position.toLowerCase()} slot`} className={cn(cls, 'cursor-pointer transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary')}>
          <PlusCircle className="h-4 w-4 text-primary" />
          <span className="text-[10px] font-semibold uppercase tracking-wider">{compact ? position : `Add ${position} member`}</span>
        </button>
      ) : (
        <div className={cls}>
          <PlusCircle className="h-4 w-4 text-primary" />
          <span className="text-[10px] font-semibold uppercase tracking-wider">{position} slot open</span>
        </div>
      )}
    </li>
  );
}

const BIG_TREE = 40;
const clampZoom = (n: number) => Math.min(1.4, Math.max(0.3, Math.round(n * 10) / 10));

/** `addMemberAs` (the signed-in Admin's uid) turns open slots into buttons that open the add-member popup. */
export function GenealogyTree({ rootId, unrestricted, joinCodes, addMemberAs }: { rootId: string; unrestricted?: boolean; joinCodes?: JoinCodes; addMemberAs?: string }) {
  const { toast } = useToast();
  const prices = usePlanPrices();
  const [slot, setSlot] = useState<OpenSlot | null>(null);
  const [dataRoot, setDataRoot] = useState(rootId);      // root of the loaded subtree
  const [focusId, setFocusId] = useState(rootId);        // member currently shown at the top
  const [data, setData] = useState<{ nodes: Map<string, TreeMember>; truncated: boolean } | null>(null);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [highlight, setHighlight] = useState<string | null>(null);
  const [userView, setUserView] = useState<'chart' | 'list' | null>(null);
  const [userCompact, setUserCompact] = useState<boolean | null>(null);
  const [zoom, setZoom] = useState(1);
  const canvas = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => { setDataRoot(rootId); setFocusId(rootId); }, [rootId]);
  useEffect(() => { const v = localStorage.getItem('tree-view'); if (v === 'chart' || v === 'list') setUserView(v); }, []);
  // Phones start a little zoomed out so a whole generation fits; set after mount to avoid a hydration mismatch.
  useEffect(() => { if (window.innerWidth < 640) setZoom(0.8); }, []);

  useEffect(() => {
    let live = true;
    setError('');
    apiRequest(`/api/network/tree?root=${encodeURIComponent(dataRoot)}`).then((r) => {
      if (!live) return;
      const nodes = new Map<string, TreeMember>((r.nodes as TreeMember[]).map((n) => [n.uid, n]));
      setData({ nodes, truncated: Boolean(r.truncated) });
      // Open the top member, and anyone not activated yet so their downline is visible straight away.
      setExpanded(new Set([...nodes.values()].filter((n) => (n.uid === dataRoot || !isActivated(n)) && (n.leftChildId || n.rightChildId)).map((n) => n.uid)));
    }).catch((e) => { if (live) setError(e.message || 'Could not load the network.'); });
    return () => { live = false; };
  }, [dataRoot]);

  const nodes = data?.nodes ?? new Map<string, TreeMember>();
  const view = userView ?? (nodes.size > BIG_TREE ? 'list' : 'chart');
  const compact = userCompact ?? nodes.size > BIG_TREE;

  const toggle = useCallback((uid: string) => setExpanded((s) => { const n = new Set(s); n.has(uid) ? n.delete(uid) : n.add(uid); return n; }), []);
  const focus = useCallback((uid: string) => {
    if (!nodes.has(uid) || (data?.truncated && uid !== dataRoot)) setDataRoot(uid);
    setFocusId(uid);
    setExpanded((s) => new Set(s).add(uid));
    canvas.current?.scrollTo({ top: 0, left: 0 });
  }, [nodes, data?.truncated, dataRoot]);

  const crumbs = useMemo(() => {
    const out: { uid: string; name: string }[] = [];
    for (let m = nodes.get(focusId), hops = 0; m && hops < 5000; m = m.uid !== dataRoot && m.parentId ? nodes.get(m.parentId) : undefined, hops++) out.unshift({ uid: m.uid, name: m.name });
    return out;
  }, [nodes, focusId, dataRoot]);

  /** Show N levels below the focused member (0 = only the member, 'all' = everything). */
  function setLevels(depth: number | 'all') {
    const open = new Set<string>();
    const walk = (uid: string, d: number) => {
      const n = nodes.get(uid);
      if (!n || !(n.leftChildId || n.rightChildId) || (depth !== 'all' && d >= depth)) return;
      open.add(uid);
      if (n.leftChildId) walk(n.leftChildId, d + 1);
      if (n.rightChildId) walk(n.rightChildId, d + 1);
    };
    walk(focusId, 0);
    setExpanded(open);
  }

  function jump(uid: string) {
    const path: string[] = [];
    let underFocus = false;
    for (let m = nodes.get(uid), hops = 0; m && hops < 5000; m = m.parentId ? nodes.get(m.parentId) : undefined, hops++) {
      path.push(m.uid);
      if (m.uid === focusId) underFocus = true;
    }
    if (!underFocus) setFocusId(dataRoot);
    setExpanded((s) => new Set([...s, ...path.slice(1)]));
    setHighlight(uid);
    setTimeout(() => document.getElementById(`tn-${uid}`)?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' }), 80);
    setTimeout(() => setHighlight((h) => (h === uid ? null : h)), 2800);
  }

  function fit() {
    setZoom(1);
    // Measure after the 100 % layout has been painted.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const w = content.current?.firstElementChild?.getBoundingClientRect().width, box = canvas.current?.clientWidth;
      if (w && box) { setZoom(clampZoom((box - 32) / w)); canvas.current?.scrollTo({ left: 0, top: 0 }); }
    }));
  }

  // Drag-to-pan with the mouse (touch already pans natively); Ctrl + wheel zooms.
  useEffect(() => {
    const el = canvas.current;
    if (!el || view !== 'chart') return;
    let drag: { x: number; y: number; left: number; top: number } | null = null;
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || (e.target as HTMLElement).closest('button, a, input')) return;
      drag = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
      el.classList.add('cursor-grabbing');
    };
    const move = (e: PointerEvent) => { if (drag) { el.scrollLeft = drag.left - (e.clientX - drag.x); el.scrollTop = drag.top - (e.clientY - drag.y); } };
    const up = () => { drag = null; el.classList.remove('cursor-grabbing'); };
    const wheel = (e: WheelEvent) => { if (e.ctrlKey) { e.preventDefault(); setZoom((z) => clampZoom(z + (e.deltaY < 0 ? 0.1 : -0.1))); } };
    el.addEventListener('pointerdown', down); window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { el.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); el.removeEventListener('wheel', wheel); };
  }, [view, data]);

  const ctx = useMemo(() => ({
    nodes, prices, expanded, toggle, focusId, focus, highlight, compact, unrestricted, joinCodes,
    addSlot: addMemberAs ? (parentUid: string, parentName: string, side: 'left' | 'right') => setSlot({ parentUid, parentName, side, adminUid: addMemberAs }) : null,
    copyJoinLink: (node: TreeMember, code: string) => {
      navigator.clipboard.writeText(`${window.location.origin}/register?ref=${code}&under=${node.uid}`);
      toast({ title: 'Join link copied', description: `New member will be placed on the ${node.leg} side below ${node.name}.` });
    },
  }), [nodes, prices, expanded, toggle, focusId, focus, highlight, compact, unrestricted, joinCodes, addMemberAs, toast]);

  if (error) return <p role="alert" className="p-6 text-sm text-destructive">{error}</p>;
  if (!data || !nodes.has(focusId)) return <TreeSkeleton />;

  return (
    <div className="p-2 sm:p-6">
      <TreeLegend className="mb-4" />
      <TreeToolbar
        nodes={nodes} crumbs={crumbs} onFocus={focus} onJump={jump}
        view={view} setView={(v) => { setUserView(v); localStorage.setItem('tree-view', v); }}
        onLevels={setLevels}
        zoom={zoom} setZoom={(fn) => setZoom((z) => clampZoom(fn(z)))} onFit={fit}
        compact={compact} setCompact={setUserCompact} count={nodes.size}
      />
      {data.truncated && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">Showing the first {nodes.size} members. Use “Focus” on a member to load their whole team.</p>}

      <TreeCtx.Provider value={ctx}>
        <div ref={canvas} className={cn('max-h-[70dvh] overflow-auto overscroll-contain rounded-2xl border bg-muted/30 p-2 sm:p-6', view === 'chart' ? 'touch-pan-x touch-pan-y cursor-grab select-none sm:max-h-[78dvh]' : 'sm:max-h-[78dvh]')} style={view === 'chart' ? { backgroundImage: 'radial-gradient(hsl(var(--border)) 1px, transparent 1px)', backgroundSize: '18px 18px' } : undefined}>
          {view === 'chart' ? (
            <div ref={content} className="flex min-w-max justify-center pb-10" style={{ zoom } as CSSProperties}>
              <ul className="gt"><TreeNode id={focusId} /></ul>
            </div>
          ) : <TreeList rootId={focusId} />}
        </div>
      </TreeCtx.Provider>
      <AddMemberDialog slot={slot} onClose={() => setSlot(null)} />
      <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground"><Users className="h-3 w-3" />{view === 'chart' ? 'Drag the chart to move around, Ctrl + scroll to zoom. ' : ''}Green dot = KYC verified, amber = pending, red = rejected.</p>
    </div>
  );
}

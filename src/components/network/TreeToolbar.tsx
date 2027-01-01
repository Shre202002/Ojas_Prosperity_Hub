'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, LayoutList, Maximize2, Minus, Network, Plus, Rows3, ScanSearch, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { TreeMember } from './tree-shared';

function Btn({ onClick, label, active, children }: { onClick: () => void; label: string; active?: boolean; children: ReactNode }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} aria-pressed={active} className={cn('flex h-10 items-center justify-center gap-1.5 rounded-lg border bg-card px-3 text-xs font-medium transition-colors hover:bg-muted sm:h-8 sm:px-2.5', active && 'border-primary bg-primary/10 text-primary')}>{children}</button>
  );
}

export type ToolbarProps = {
  nodes: Map<string, TreeMember>;
  crumbs: { uid: string; name: string }[];
  onFocus: (uid: string) => void;
  onJump: (uid: string) => void;
  view: 'chart' | 'list';
  setView: (v: 'chart' | 'list') => void;
  onLevels: (depth: number | 'all') => void;
  zoom: number;
  setZoom: (fn: (z: number) => number) => void;
  onFit: () => void;
  compact: boolean;
  setCompact: (v: boolean) => void;
  count: number;
};

export function TreeToolbar(p: ToolbarProps) {
  const [q, setQ] = useState('');
  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    const out: TreeMember[] = [];
    for (const n of p.nodes.values()) {
      if (String(n.name || '').toLowerCase().includes(t) || String(n.username || '').toLowerCase().includes(t) || n.uid === q.trim()) { out.push(n); if (out.length >= 8) break; }
    }
    return out;
  }, [q, p.nodes]);
  const chart = p.view === 'chart';

  return (
    <div className="mb-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && matches[0]) { p.onJump(matches[0].uid); setQ(''); } if (e.key === 'Escape') setQ(''); }}
            placeholder={`Find a member (${p.count} loaded)…`}
            aria-label="Find a member in this tree"
            className="h-10 w-full rounded-lg border bg-card pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary sm:h-8"
          />
          {q.trim().length >= 2 && (
            <ul className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-lg border bg-popover p-1 shadow-lg">
              {matches.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">No member found</li>}
              {matches.map((m) => (
                <li key={m.uid}>
                  <button onClick={() => { p.onJump(m.uid); setQ(''); }} className="flex w-full flex-col rounded-md px-3 py-1.5 text-left hover:bg-muted">
                    <span className="truncate text-sm font-medium">{m.name}</span>
                    <span className="truncate text-[11px] text-muted-foreground">{m.username ? `@${m.username} · ` : ''}{m.position ? `${m.position} side` : m.rank}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center rounded-lg border bg-card p-0.5" role="group" aria-label="Tree view">
          <button onClick={() => p.setView('chart')} aria-pressed={chart} className={cn('flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-medium sm:h-7', chart && 'bg-primary text-primary-foreground')}><Network className="h-3.5 w-3.5" />Chart</button>
          <button onClick={() => p.setView('list')} aria-pressed={!chart} className={cn('flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-medium sm:h-7', !chart && 'bg-primary text-primary-foreground')}><LayoutList className="h-3.5 w-3.5" />List</button>
        </div>

        <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Tree controls">
          <Btn onClick={() => p.onLevels('all')} label="Expand all"><ChevronsUpDown className="h-3.5 w-3.5" /><span className="hidden sm:inline">All</span></Btn>
          {[1, 2, 3].map((n) => <Btn key={n} onClick={() => p.onLevels(n)} label={`Show ${n} level${n > 1 ? 's' : ''}`}><span className="tabular-nums">L{n}</span></Btn>)}
          <Btn onClick={() => p.onLevels(0)} label="Collapse all"><ChevronsDownUp className="h-3.5 w-3.5" /><span className="hidden sm:inline">Collapse</span></Btn>
          {chart && (
            <>
              <span className="mx-1 h-5 w-px bg-border" />
              <Btn onClick={() => p.setZoom((z) => z - 0.1)} label="Zoom out"><Minus className="h-3.5 w-3.5" /></Btn>
              <span className="w-10 text-center text-xs font-medium tabular-nums">{Math.round(p.zoom * 100)}%</span>
              <Btn onClick={() => p.setZoom((z) => z + 0.1)} label="Zoom in"><Plus className="h-3.5 w-3.5" /></Btn>
              <Btn onClick={() => p.setZoom(() => 1)} label="Reset zoom"><Maximize2 className="h-3.5 w-3.5" /></Btn>
              <Btn onClick={p.onFit} label="Fit whole tree on screen"><ScanSearch className="h-3.5 w-3.5" /><span className="hidden sm:inline">Fit</span></Btn>
              <Btn onClick={() => p.setCompact(!p.compact)} label="Compact cards" active={p.compact}><Rows3 className="h-3.5 w-3.5" /><span className="hidden sm:inline">Compact</span></Btn>
            </>
          )}
        </div>
      </div>

      {p.crumbs.length > 1 && (
        <nav aria-label="Path" className="flex flex-wrap items-center gap-1 text-xs">
          {p.crumbs.map((c, i) => (
            <span key={c.uid} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="h-3 w-3 text-muted-foreground" />}
              {i === p.crumbs.length - 1
                ? <span className="font-semibold">{c.name}</span>
                : <button onClick={() => p.onFocus(c.uid)} className="max-w-[9rem] truncate rounded px-1 text-primary hover:underline">{c.name}</button>}
            </span>
          ))}
        </nav>
      )}
    </div>
  );
}

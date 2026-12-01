'use client';

import Link from 'next/link';
import { Trophy } from 'lucide-react';
import { GlassCard, ProgressBar } from '@/components/vertix/primitives';
import { nextRank, pairsOf, rankOf, rankProgress } from '@/lib/ranks';

/** Dashboard card: the member's current rank, pairs achieved and progress to the next rank. */
export function RankCard({ leftBV, rightBV }: { leftBV: number; rightBV: number }) {
  const pairs = pairsOf(leftBV, rightBV);
  const rank = rankOf(pairs), next = nextRank(pairs);
  return (
    <GlassCard className="mb-4 sm:mb-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-white" style={{ background: 'var(--vx-accent)' }}><Trophy className="h-6 w-6" /></span>
          <div className="min-w-0">
            <p className="text-xs font-medium" style={{ color: 'var(--vx-mute)' }}>Your rank</p>
            <p className="truncate text-xl font-semibold sm:text-2xl">{rank ? rank.name : 'No rank yet'}</p>
            <p className="text-xs" style={{ color: 'var(--vx-mute)' }}>{pairs.toLocaleString('en-IN')} pair{pairs === 1 ? '' : 's'} · 1 pair = 2,500 BV left + 2,500 BV right</p>
          </div>
        </div>
        <div className="min-w-0 flex-1 sm:max-w-md">
          {next ? (
            <>
              <div className="mb-2 flex justify-between gap-2 text-xs"><span className="font-medium">Next: {next.name}</span><span style={{ color: 'var(--vx-mute)' }}>{pairs.toLocaleString('en-IN')} / {next.pairs.toLocaleString('en-IN')} pairs</span></div>
              <ProgressBar pct={rankProgress(pairs)} />
              <p className="mt-1.5 text-[11px]" style={{ color: 'var(--vx-mute)' }}>{(next.pairs - pairs).toLocaleString('en-IN')} more pairs · Reward: {next.reward} + {next.bonus} bonus</p>
            </>
          ) : <p className="text-sm font-medium">Top rank reached. Congratulations!</p>}
          <Link href="/dashboard/ranks" className="mt-2 inline-block text-xs font-semibold underline underline-offset-4" style={{ color: 'var(--vx-accent)' }}>See all 17 ranks</Link>
        </div>
      </div>
    </GlassCard>
  );
}

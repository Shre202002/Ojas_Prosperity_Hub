'use client';

import { Check, Loader2, Trophy } from 'lucide-react';
import { useAuth, useUser, useFirestore, useDoc, useMemoFirebase, doc } from '@/lib/app-auth';
import { RANK_LADDER, nextRank, pairsOf, rankOf, rankProgress } from '@/lib/ranks';
import { PAIR_BV } from '@/lib/ranks';

const n = (v: number) => v.toLocaleString('en-IN');

export default function RanksPage() {
  const auth = useAuth();
  const { user } = useUser(auth);
  const db = useFirestore();
  const ref = useMemoFirebase(() => (user && db ? doc(db, 'distributors', user.uid) : null), [db, user?.uid]);
  const { data: me } = useDoc(ref);
  if (!me) return <div className="flex min-h-[40vh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;

  const pairs = pairsOf(me.leftBV, me.rightBV);
  const current = rankOf(pairs), next = nextRank(pairs);

  return (
    <div className="space-y-6 py-2 sm:py-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-headline font-bold sm:text-4xl"><Trophy className="h-7 w-7 text-primary" />My Rank</h1>
        <p className="mt-2 text-sm text-muted-foreground">Ranks are earned by pairs: 1 pair = {n(PAIR_BV)} BV on your left matched with {n(PAIR_BV)} BV on your right. Your progress is cumulative, so past work always counts. Rewards, bonuses and royalty are given on achieving the rank, as per company rules.</p>
      </div>

      <div className="rounded-2xl border bg-card p-4 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Current rank</p>
        <p className="mt-1 text-2xl font-bold text-primary sm:text-3xl">{current ? current.name : 'No rank yet'}</p>
        <p className="text-sm text-muted-foreground">{n(pairs)} pairs · left {n(Number(me.leftBV || 0))} BV · right {n(Number(me.rightBV || 0))} BV</p>
        {next && (
          <div className="mt-4">
            <div className="mb-1.5 flex justify-between gap-2 text-xs"><span className="font-medium">Next: {next.name}</span><span className="text-muted-foreground">{n(pairs)} / {n(next.pairs)} pairs</span></div>
            <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${rankProgress(pairs)}%` }} /></div>
            <p className="mt-1.5 text-xs text-muted-foreground">{n(next.pairs - pairs)} more pairs to go.</p>
          </div>
        )}
      </div>

      {/* Phones: one card per rank. Larger screens: the brochure table. */}
      <div className="grid gap-3 md:hidden">
        {RANK_LADDER.map((r) => {
          const done = pairs >= r.pairs, now = current?.slug === r.slug;
          return (
            <div key={r.slug} className={`rounded-xl border p-4 ${now ? 'ring-2' : ''}`} style={{ borderColor: done ? r.color : undefined, background: done ? `color-mix(in srgb, ${r.color} 10%, transparent)` : undefined, ...(now ? { ['--tw-ring-color' as any]: r.color } : {}) }}>
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2 font-semibold"><span className="h-3 w-3 rounded-full" style={{ background: r.color }} />{r.level}. {r.name}</p>
                {done && <Check className="h-5 w-5" style={{ color: r.color }} aria-label="Achieved" />}
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Pairs</dt><dd className="text-right font-medium">{n(r.pairs)}</dd>
                <dt className="text-muted-foreground">Team BV</dt><dd className="text-right font-medium">{n(r.teamBv)}</dd>
                <dt className="text-muted-foreground">Reward</dt><dd className="text-right font-medium">{r.reward}</dd>
                <dt className="text-muted-foreground">Bonus</dt><dd className="text-right font-medium">{r.bonus}</dd>
                <dt className="text-muted-foreground">Royalty (CTO)</dt><dd className="text-right font-medium">{r.royalty}</dd>
              </dl>
            </div>
          );
        })}
      </div>

      <div className="hidden overflow-x-auto rounded-2xl border md:block">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="bg-muted text-left text-xs uppercase tracking-wider text-muted-foreground"><tr><th className="px-4 py-3">#</th><th className="px-4 py-3">Rank</th><th className="px-4 py-3 text-right">Pairs</th><th className="px-4 py-3 text-right">Team BV</th><th className="px-4 py-3">Reward</th><th className="px-4 py-3">Bonus</th><th className="px-4 py-3">Royalty (CTO)</th><th className="px-4 py-3" /></tr></thead>
          <tbody>
            {RANK_LADDER.map((r) => {
              const done = pairs >= r.pairs, now = current?.slug === r.slug;
              return (
                <tr key={r.slug} className="border-t" style={{ background: now ? `color-mix(in srgb, ${r.color} 18%, transparent)` : done ? `color-mix(in srgb, ${r.color} 8%, transparent)` : undefined }}>
                  <td className="px-4 py-3 text-muted-foreground">{r.level}</td>
                  <td className="px-4 py-3 font-semibold"><span className="mr-2 inline-block h-3 w-3 rounded-full align-middle" style={{ background: r.color }} />{r.name}{now && <span className="ml-2 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase text-white" style={{ background: r.color }}>You are here</span>}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{n(r.pairs)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{n(r.teamBv)}</td>
                  <td className="px-4 py-3">{r.reward}</td>
                  <td className="px-4 py-3">{r.bonus}</td>
                  <td className="px-4 py-3">{r.royalty}</td>
                  <td className="px-4 py-3">{done && <Check className="h-4 w-4" style={{ color: r.color }} aria-label="Achieved" />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

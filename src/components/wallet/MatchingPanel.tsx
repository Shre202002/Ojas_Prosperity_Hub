'use client';
import { useEffect, useState } from 'react';
import { apiRequest } from '@/lib/app-auth';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

type Summary = { leftBv: number; rightBv: number; matchedBv: number; carrySide: 'left' | 'right' | null; carryBv: number; levels: number };
const n = (value: number) => Number(value || 0).toLocaleString('en-IN');

export function MatchingPanel() {
  const [data, setData] = useState<Summary | null>(null), [rate, setRate] = useState(0.15), [error, setError] = useState('');
  useEffect(() => {
    Promise.all([apiRequest('/api/matching'), apiRequest('/api/settings')])
      .then(([matching, settings]) => { setData(matching.data); setRate(Number(settings.data.matchingRate || 0.15)); })
      .catch((e: any) => setError(e.message || 'Could not load matching.'));
  }, []);
  const stat = (label: string, value: string) => <div className="rounded-xl bg-muted p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="text-xl font-bold">{value}</p></div>;
  return <Card><CardHeader><CardTitle>BV Matching</CardTitle></CardHeader><CardContent className="space-y-4">
    {error ? <p className="text-sm text-destructive">{error}</p> : !data ? <p className="text-sm text-muted-foreground">Loading…</p> : <>
      <p className="text-sm text-muted-foreground">Your matching bonus is credited automatically. Every purchase in your left and right team, up to {data.levels} levels below you, adds to that side. The volume matched on both sides earns {+(rate * 100).toFixed(2)}% on each side (for example 2,500 left + 2,500 right pays {n(2500 * 2 * rate)} BV). The extra on the bigger side is carried forward until the other side catches up.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stat('Left team volume', `${n(data.leftBv)} BV`)}
        {stat('Right team volume', `${n(data.rightBv)} BV`)}
        {stat('Matched so far (each side)', `${n(data.matchedBv)} BV`)}
        {stat('Carried forward', data.carrySide ? `${n(data.carryBv)} BV on ${data.carrySide}` : '—')}
      </div></>}
  </CardContent></Card>;
}

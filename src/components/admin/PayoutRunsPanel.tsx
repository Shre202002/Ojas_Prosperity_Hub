'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Play, Search } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/app-auth';

const inr = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const bv = (n: number) => `${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} BV`;
const slotLabel = (id: string) => `${id.slice(0, 10)} ${id.endsWith('T12') ? '12:00 noon' : '12:00 midnight'} IST`;
const SKIP: Record<string, string> = { not_activated: 'Not activated (earnings held)', no_upi: 'No payout UPI added' };
function Copy({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="ml-2 rounded border px-2 py-0.5 text-[11px] font-semibold" onClick={() => { navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => undefined); }}>{done ? 'Copied' : 'Copy'}</button>;
}

/** Automatic payout runs (12 noon / 12 midnight IST): who to pay, what was capped, and a full member history to check it is real. */
export function PayoutRunsPanel({ onChanged }: { onChanged?: () => void }) {
  const { toast } = useToast();
  const [data, setData] = useState<any>(null), [loading, setLoading] = useState(true), [running, setRunning] = useState(false);
  const [q, setQ] = useState(''), [results, setResults] = useState<any[]>([]), [detail, setDetail] = useState<any>(null);

  const load = useCallback(async () => { try { setData(await apiRequest('/api/admin/payout-runs')); } catch (e: any) { toast({ variant: 'destructive', title: 'Could not load payout runs', description: e.message }); } finally { setLoading(false); } }, [toast]);
  useEffect(() => { load(); }, [load]);

  const runNow = async () => {
    setRunning(true);
    try { const r = await apiRequest('/api/admin/payout-runs', 'POST', {}); toast({ title: r.alreadyRun ? 'This slot already ran' : 'Payout run finished', description: r.totals ? `${r.totals.members} payouts, ${inr(r.totals.sendInr)} to transfer.` : undefined }); await load(); onChanged?.(); }
    catch (e: any) { toast({ variant: 'destructive', title: 'Run failed', description: e.message }); }
    finally { setRunning(false); }
  };
  const search = async () => { if (!q.trim()) { setResults([]); return; } try { setResults((await apiRequest(`/api/admin/payout-runs?q=${encodeURIComponent(q.trim())}`)).data); } catch (e: any) { toast({ variant: 'destructive', title: 'Search failed', description: e.message }); } };
  const open = async (uid: string) => { try { setDetail((await apiRequest(`/api/admin/payout-runs?member=${uid}`)).data); } catch (e: any) { toast({ variant: 'destructive', title: 'Could not load member', description: e.message }); } };

  if (loading) return <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />;
  const runs: any[] = data?.data || [], latest = runs[0];
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
          <div><CardTitle>Automatic payouts</CardTitle><p className="mt-1 text-sm text-muted-foreground">Checked every hour and created at 12 noon and 12 midnight (IST). Next: <b>{data?.nextPayoutAt ? new Date(data.nextPayoutAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '-'} IST</b></p></div>
          <Button variant="outline" onClick={runNow} disabled={running}>{running ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}Run current slot now</Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {!latest && <p className="text-sm text-muted-foreground">No payout run yet.</p>}
          {latest && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"><b>{slotLabel(latest._id)}</b><Badge variant="outline">{latest.status}</Badge><span>{latest.totals?.members ?? 0} to pay</span><span>Transfer <b>{inr(latest.totals?.sendInr)}</b></span><span>Deductions {inr(latest.totals?.feesInr)}</span><span className="text-red-700">Capped to company {inr(latest.totals?.forfeitInr)}</span></div>
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="bg-muted text-xs uppercase tracking-wide"><tr><th className="p-2">Member</th><th className="p-2">UPI</th><th className="p-2">Earned</th><th className="p-2">Capped (company)</th><th className="p-2">Gross</th><th className="p-2">Deductions</th><th className="p-2">To transfer</th></tr></thead>
                  <tbody className="divide-y">
                    {(latest.lines || []).map((l: any) => (
                      <tr key={l.uid} className={l.skipped ? 'bg-amber-50/60' : ''}>
                        <td className="p-2"><button className="font-semibold text-primary underline-offset-2 hover:underline" onClick={() => open(l.uid)}>{l.name || l.uid.slice(0, 8)}</button></td>
                        <td className="p-2 font-mono text-xs">{l.upi ? <>{l.upi}<Copy value={l.upi} /></> : '-'}</td>
                        <td className="p-2">{bv(l.balanceBv)}</td>
                        <td className="p-2 text-red-700">{l.forfeitBv > 0 ? bv(l.forfeitBv) : '-'}</td>
                        <td className="p-2">{l.skipped ? <span className="text-xs text-amber-800">{SKIP[l.skipped] || l.skipped}</span> : inr(l.grossInr)}</td>
                        <td className="p-2">{l.skipped ? '' : inr(l.feesInr)}</td>
                        <td className="p-2 font-bold">{l.skipped ? '' : inr(l.sendInr)}</td>
                      </tr>
                    ))}
                    {!(latest.lines || []).length && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground">Nobody had earnings in this run.</td></tr>}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">Mark each transfer as paid in the list below once you have sent the money.</p>
            </div>
          )}
          {runs.length > 1 && <div className="text-xs text-muted-foreground"><b>Earlier runs:</b> {runs.slice(1).map((r) => `${slotLabel(r._id)} (${r.totals?.members ?? 0} paid, ${inr(r.totals?.sendInr)}, capped ${inr(r.totals?.forfeitInr)})`).join(' · ')}</div>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Check a member</CardTitle><p className="text-sm text-muted-foreground">Search by name, username, phone, UPI ID or the member's left / right referral code.</p></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2"><Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="Search member…" /><Button variant="outline" onClick={search}><Search className="mr-2 h-4 w-4" />Search</Button></div>
          {results.map((m) => <button key={m.uid} onClick={() => open(m.uid)} className="block w-full rounded-lg border p-2 text-left text-sm hover:bg-muted"><b>{m.name}</b> {m.username && <span className="text-muted-foreground">@{m.username}</span>} <span className="text-muted-foreground">· {m.phone || 'no phone'} · {m.payoutUpi || 'no UPI'}</span></button>)}
          {detail && (
            <div className="space-y-3 rounded-xl border p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2"><b className="text-base">{detail.member.name}</b>{detail.member.username && <span className="text-muted-foreground">@{detail.member.username}</span>}<Badge className={detail.member.activated ? 'bg-emerald-600' : 'bg-amber-500'}>{detail.member.activated ? `Plan ${detail.member.planId}` : 'Not activated'}</Badge><Badge variant="outline">KYC {detail.member.kycStatus}</Badge></div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <Stat label="Payout UPI" value={detail.member.payoutUpi || 'Not added'} />
                <Stat label="Plan capping" value={detail.cappingInr ? `${inr(detail.cappingInr)} per payout` : 'None'} />
                <Stat label="Waiting balance" value={bv(detail.member.heldBv)} />
                <Stat label="Total earned" value={bv(detail.totalEarnedBv)} />
                <Stat label="Direct sponsor" value={bv(detail.earnedBv.direct_sponsor)} />
                <Stat label="Matching" value={bv(detail.earnedBv.matching)} />
                <Stat label="Repurchase" value={bv(detail.earnedBv.repurchase)} />
                <Stat label="Sent so far" value={inr(detail.totals.sentInr)} />
                <Stat label="Capped to company" value={`${bv(detail.totals.cappedBv)} (${inr(detail.totals.cappedInr)})`} />
                <Stat label="Members added" value={`${detail.team.directs} direct (${detail.team.activeDirects} active)`} />
                <Stat label="Team left / right" value={`${detail.team.left} / ${detail.team.right} members`} />
                <Stat label="Team BV left / right" value={`${Number(detail.team.leftBv).toLocaleString('en-IN')} / ${Number(detail.team.rightBv).toLocaleString('en-IN')}`} />
              </div>
              <p className="text-xs text-muted-foreground">Referral codes: left <span className="font-mono">{detail.member.leftReferralCode}</span> · right <span className="font-mono">{detail.member.rightReferralCode}</span></p>
              <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-xs"><thead className="bg-muted uppercase"><tr><th className="p-2">Run</th><th className="p-2">Earned</th><th className="p-2">Capped</th><th className="p-2">Gross</th><th className="p-2">Sent</th><th className="p-2">Status</th></tr></thead><tbody className="divide-y">{detail.payouts.map((p: any) => <tr key={p.id}><td className="p-2">{slotLabel(p.runId)}</td><td className="p-2">{bv(p.earnedBv)}</td><td className="p-2 text-red-700">{bv(p.forfeitBv)}</td><td className="p-2">{inr(p.grossInr)}</td><td className="p-2 font-semibold">{inr(p.sendInr)}</td><td className="p-2">{p.status}</td></tr>)}{!detail.payouts.length && <tr><td colSpan={6} className="p-3 text-center text-muted-foreground">No payouts yet.</td></tr>}</tbody></table></div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
function Stat({ label, value }: { label: string; value: string }) { return <div className="rounded-lg bg-muted/50 p-2"><p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p><p className="font-semibold break-all">{value}</p></div>; }

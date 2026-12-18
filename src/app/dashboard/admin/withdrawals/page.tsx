'use client';

import { readJson, shrinkImage } from '@/lib/upload-utils';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2, XCircle } from 'lucide-react';
import { apiRequest } from '@/lib/app-auth';
import { openProof } from '@/lib/proof-view';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { PayoutRunsPanel } from '@/components/admin/PayoutRunsPanel';

const inr = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const OPEN = ['pending', 'approved', 'processing'];
const STATUS: Record<string, { label: string; cls: string }> = { pending: { label: 'Waiting', cls: 'bg-amber-500' }, approved: { label: 'Approved', cls: 'bg-amber-500' }, processing: { label: 'Processing', cls: 'bg-amber-500' }, paid: { label: 'Paid', cls: 'bg-emerald-600' }, rejected: { label: 'Rejected', cls: 'bg-red-600' }, failed: { label: 'Failed', cls: 'bg-red-600' } };

function Copy({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="ml-2 rounded border px-2 py-0.5 text-[11px] font-semibold" onClick={() => { navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => undefined); }}>{done ? 'Copied' : 'Copy'}</button>;
}

export default function AdminWithdrawalsPage() {
  const { toast } = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState('');
  const [payFor, setPayFor] = useState<any>(null);
  const [txn, setTxn] = useState(''), [note, setNote] = useState(''), [proof, setProof] = useState<File | null>(null);

  const load = useCallback(async () => { const r = await apiRequest('/api/admin/withdrawals'); setRows(r.data || []); }, []);
  useEffect(() => { load().catch((e) => toast({ variant: 'destructive', title: 'Could not load transfers', description: e.message })).finally(() => setLoading(false)); }, [load, toast]);

  async function reject(row: any) {
    const reason = window.prompt('Reason shown to the member:', 'Bank details could not be verified.');
    if (reason === null) return;
    setWorking(row._id);
    try { await apiRequest('/api/admin/withdrawals', 'PATCH', { id: row._id, status: 'rejected', reason }); await load(); toast({ title: 'Request rejected', description: 'The amount was returned to the member’s rupee wallet.' }); }
    catch (e: any) { toast({ variant: 'destructive', title: 'Action failed', description: e.message }); }
    finally { setWorking(''); }
  }

  async function markPaid() {
    if (!payFor) return;
    setWorking(payFor._id);
    try {
      const form = new FormData(); form.append('id', payFor._id); form.append('transactionId', txn); form.append('note', note); if (proof) form.append('proof', proof);
      const res = await fetch('/api/admin/withdrawals/pay', { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('sjapl_session_token') || ''}` }, body: form });
      const result = await readJson(res); if (!res.ok) throw new Error(result.error || 'Could not mark as paid.');
      setPayFor(null); await load(); toast({ title: 'Marked as paid', description: 'The member has been notified.' });
    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not mark as paid', description: e.message }); }
    finally { setWorking(''); }
  }

  if (loading) return <Loader2 className="mx-auto mt-16 h-10 w-10 animate-spin text-primary" />;
  const open = rows.filter((r) => OPEN.includes(r.status)), done = rows.filter((r) => !OPEN.includes(r.status));

  const card = (r: any) => {
    const s = STATUS[r.status] || { label: r.status, cls: 'bg-muted' };
    const waiting = OPEN.includes(r.status);
    return (
      <Card key={r._id} className={waiting ? 'border-amber-300' : undefined}>
        <CardContent className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-1 text-sm">
            <p className="flex flex-wrap items-center gap-2 text-base font-semibold">{r.member?.name || r.userId}<span className="font-normal text-muted-foreground break-all">{r.member?.email}</span><Badge className={`${s.cls} border-none`}>{s.label}</Badge></p>
            <p className="text-xl font-bold">{inr(r.amount)} <span className="text-sm font-normal text-muted-foreground">to {r.method === 'bank' ? 'bank account' : 'UPI'}{r.member?.phone ? ` · ${r.member.phone}` : ''}</span></p>
            {r.method === 'bank' ? (
              <div className="space-y-0.5 rounded-lg bg-muted/50 p-2">
                <p>Holder: <b>{r.accountDetails?.holderName}</b><Copy value={r.accountDetails?.holderName || ''} /></p>
                <p>Account: <b className="font-mono">{r.accountDetails?.accountNumber}</b><Copy value={r.accountDetails?.accountNumber || ''} /></p>
                <p>IFSC: <b className="font-mono">{r.accountDetails?.ifsc}</b><Copy value={r.accountDetails?.ifsc || ''} /></p>
              </div>
            ) : <p>UPI: <b className="font-mono break-all">{r.accountDetails?.upi}</b><Copy value={r.accountDetails?.upi || ''} /></p>}
            <p className="text-xs text-muted-foreground">Requested {new Date(r.createdAt).toLocaleString('en-IN')}{r.paidAt ? ` · Paid ${new Date(r.paidAt).toLocaleString('en-IN')}` : ''}</p>
            {r.transactionId && <p className="text-xs">Transaction ID <b className="font-mono">{r.transactionId}</b>{r.hasProof && <button type="button" onClick={() => openProof(r._id).catch((e) => toast({ variant: 'destructive', title: 'Could not open proof', description: e.message }))} className="ml-2 inline-flex items-center gap-1 font-semibold text-primary underline"><ExternalLink className="h-3 w-3" />Proof</button>}</p>}
            {r.status === 'rejected' && r.payoutError && <p className="text-xs text-red-600">Reason: {r.payoutError}</p>}
          </div>
          {waiting && (
            <div className="flex w-full gap-2 lg:w-auto">
              <Button className="flex-1 bg-emerald-700 text-white hover:bg-emerald-800 lg:flex-none" disabled={working === r._id} onClick={() => { setPayFor(r); setTxn(''); setNote(''); setProof(null); }}><CheckCircle2 className="mr-2 h-4 w-4" />Mark paid</Button>
              <Button variant="destructive" className="flex-1 lg:flex-none" disabled={working === r._id} onClick={() => reject(r)}><XCircle className="mr-2 h-4 w-4" />Reject</Button>
            </div>
          )}
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="space-y-8 py-4">
      <div><h1 className="text-2xl font-headline font-bold sm:text-4xl">Payouts and transfers</h1><p className="text-sm text-muted-foreground">Payouts are created automatically at 12 noon and 12 midnight. Transfer each one manually, then mark it paid with the Transaction ID (and a screenshot). The member is notified and locked for 12 hours.</p></div>
      <PayoutRunsPanel onChanged={() => { load().catch(() => undefined); }} />
      <section className="space-y-3"><h2 className="text-xl font-bold">Waiting ({open.length})</h2>{open.length === 0 ? <p className="text-sm text-muted-foreground">Nothing waiting.</p> : open.map(card)}</section>
      <section className="space-y-3"><h2 className="text-xl font-bold">History</h2>{done.map(card)}</section>

      <Dialog open={Boolean(payFor)} onOpenChange={(o) => { if (!o && !working) setPayFor(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Mark transfer as paid</DialogTitle><DialogDescription>{payFor ? `${inr(payFor.amount)} to ${payFor.member?.name || payFor.userId}` : ''}</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="p-txn">Transaction ID / UTR</Label><Input id="p-txn" value={txn} onChange={(e) => setTxn(e.target.value)} className="font-mono" /></div>
            <div className="space-y-1.5"><Label htmlFor="p-proof">Transfer screenshot (optional)</Label><Input id="p-proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={async (e) => { const picked = e.target.files?.[0]; setProof(picked ? await shrinkImage(picked) : null); }} /></div>
            <div className="space-y-1.5"><Label htmlFor="p-note">Note (optional)</Label><Input id="p-note" value={note} onChange={(e) => setNote(e.target.value)} /></div>
            <Button className="w-full" disabled={txn.trim().length < 4 || Boolean(working)} onClick={markPaid}>{working ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Confirm paid and notify member'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

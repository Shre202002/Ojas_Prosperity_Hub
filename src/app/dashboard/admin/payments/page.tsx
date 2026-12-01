'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ImagePlus, Loader2, QrCode, Search, XCircle } from 'lucide-react';
import { apiRequest } from '@/lib/app-auth';
import { COMPANY_PAYMENT } from '@/lib/payment-details';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';

const money = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const when = (d: any) => (d ? new Date(d).toLocaleString('en-IN') : '—');
const ageHours = (d: any) => Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 3_600_000));
const STATUS_LABEL: Record<string, string> = { submitted: 'Waiting', verified: 'Verified', rejected: 'Rejected' };
const STATUS_CLASS: Record<string, string> = { submitted: 'bg-amber-500', verified: 'bg-emerald-600', rejected: 'bg-red-600' };

export default function AdminPaymentsPage() {
  const { toast } = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [pending, setPending] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [working, setWorking] = useState('');
  const [utr, setUtr] = useState(''), [name, setName] = useState(''), [status, setStatus] = useState('');
  const [qr, setQr] = useState({ paymentQrUrl: '', upiId: '', payeeName: '' });
  const [savingQr, setSavingQr] = useState(false);
  const [uploading, setUploading] = useState(false);
  const requestId = useRef(0);

  // Search runs on the server against the paymentVerifications collection; a newer request always wins over a slower older one.
  const load = useCallback(async (nextPage: number, append = false) => {
    const id = ++requestId.current;
    const qs = new URLSearchParams({ page: String(nextPage) });
    if (utr.trim()) qs.set('utr', utr.trim()); if (name.trim()) qs.set('name', name.trim()); if (status) qs.set('status', status);
    const result = await apiRequest(`/api/admin/payments?${qs}`);
    if (id !== requestId.current) return;
    setRows((prev) => (append ? [...prev, ...result.data] : result.data));
    setTotal(result.total); setPending(result.pending); setPage(nextPage);
  }, [utr, name, status]);

  useEffect(() => {
    const t = setTimeout(() => { setLoading(true); load(1).catch((e) => toast({ variant: 'destructive', title: 'Could not load payments', description: e.message })).finally(() => setLoading(false)); }, 300);
    return () => clearTimeout(t);
  }, [load, toast]);
  useEffect(() => { apiRequest('/api/admin/settings').then((s) => setQr({ paymentQrUrl: s.data.paymentQrUrl || '', upiId: s.data.upiId || '', payeeName: s.data.payeeName || '' })).catch(() => undefined); }, []);

  async function decide(row: any, next: 'verified' | 'rejected') {
    let reason = '';
    if (next === 'rejected') { const r = window.prompt('Reason shown to the member (e.g. Transaction ID not found in our bank statement):', ''); if (r === null) return; reason = r; }
    else if (!window.confirm(`Mark ${money(row.amountPaid)} (Transaction ID ${row.utr}) as received and verified?`)) return;
    setWorking(row.orderId);
    try { await apiRequest('/api/admin/payments', 'PATCH', { orderId: row.orderId, status: next, reason }); await load(1); toast({ title: next === 'verified' ? 'Payment verified' : 'Payment rejected' }); }
    catch (e: any) { toast({ variant: 'destructive', title: 'Action failed', description: e.message }); }
    finally { setWorking(''); }
  }

  async function uploadQr(file?: File) {
    if (!file) return;
    setUploading(true);
    try {
      const body = new FormData(); body.append('file', file);
      const res = await fetch('/api/admin/upload', { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('sjapl_session_token') || ''}` }, body });
      const result = await res.json(); if (!res.ok) throw new Error(result.error || 'Upload failed.');
      setQr((q) => ({ ...q, paymentQrUrl: result.url }));
    } catch (e: any) { toast({ variant: 'destructive', title: 'Upload failed', description: e.message }); }
    finally { setUploading(false); }
  }

  async function saveQr() {
    setSavingQr(true);
    try { await apiRequest('/api/admin/settings', 'PATCH', qr); toast({ title: 'Payment details saved' }); }
    catch (e: any) { toast({ variant: 'destructive', title: 'Could not save', description: e.message }); }
    finally { setSavingQr(false); }
  }

  async function loadMore() { setMore(true); try { await load(page + 1, true); } catch (e: any) { toast({ variant: 'destructive', title: 'Could not load more', description: e.message }); } finally { setMore(false); } }

  const filtering = Boolean(utr.trim() || name.trim() || status);

  return (
    <div className="space-y-8 py-4">
      <div><h1 className="text-2xl font-headline font-bold sm:text-3xl">Payment Verification</h1><p className="text-sm text-muted-foreground">Members pay the company QR and submit the Transaction ID. Match each one with your bank/UPI statement, then verify (target: within 12-24 hours).</p></div>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-lg"><QrCode className="h-5 w-5 text-primary" />Company payment QR</CardTitle></CardHeader>
        <CardContent className="grid gap-5 md:grid-cols-[200px_1fr]">
          <div className="space-y-2">
            <img src={qr.paymentQrUrl || COMPANY_PAYMENT.qrImage} alt="Payment QR" className="h-48 w-48 rounded-lg border bg-white object-contain p-1" />
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold">{uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}{uploading ? 'Uploading…' : 'Replace QR image'}<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={uploading} onChange={(e) => uploadQr(e.target.files?.[0])} /></label>
          </div>
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Members see the brochure QR and bank details by default. Fill these only to override the QR, UPI ID or payee name.</p>
            <div className="space-y-1.5"><Label>Payee name</Label><Input value={qr.payeeName} onChange={(e) => setQr({ ...qr, payeeName: e.target.value })} placeholder={COMPANY_PAYMENT.payeeName} /></div>
            <div className="space-y-1.5"><Label>UPI ID</Label><Input value={qr.upiId} onChange={(e) => setQr({ ...qr, upiId: e.target.value })} placeholder={COMPANY_PAYMENT.upiId} /></div>
            <Button onClick={saveQr} disabled={savingQr}>{savingQr ? 'Saving…' : 'Save payment details'}</Button>
          </div>
        </CardContent>
      </Card>

      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-xl font-bold">All payments <span className="text-sm font-normal text-muted-foreground">({total}{filtering ? ' found' : ''} · {pending} waiting)</span></h2>
        </div>
        <div className="grid gap-3 md:grid-cols-[1fr_1fr_180px]">
          <div className="relative"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" /><Input aria-label="Search by Transaction ID" value={utr} onChange={(e) => setUtr(e.target.value)} placeholder="Search by Transaction ID" className="pl-9 font-mono" /></div>
          <div className="relative"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" /><Input aria-label="Search by user name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Search by user name" className="pl-9" /></div>
          <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm"><option value="">All statuses</option><option value="submitted">Waiting</option><option value="verified">Verified</option><option value="rejected">Rejected</option></select>
        </div>

        {loading ? <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" /> : rows.length === 0 ? <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">{filtering ? 'No payments match your search.' : 'No payments yet.'}</p> : (
          <div className="space-y-3">
            {rows.map((r) => {
              const mismatch = Math.abs(Number(r.amountPaid) - Number(r.expectedAmount)) > 0.5;
              const waiting = r.status === 'submitted';
              return (
                <Card key={r.orderId} className={waiting ? (ageHours(r.submittedAt) >= 24 ? 'border-red-300' : 'border-amber-300') : undefined}>
                  <CardContent className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
                    <div className="space-y-1 text-sm">
                      <p className="flex flex-wrap items-center gap-2 text-base font-semibold">{r.member.name || r.member.uid}<span className="font-normal text-muted-foreground">{r.member.email}</span><Badge className={STATUS_CLASS[r.status]}>{STATUS_LABEL[r.status] || r.status}</Badge></p>
                      <p>Transaction ID <b className="font-mono">{r.utr}</b> · from {r.payerName}</p>
                      <p>Plan <b className="uppercase">{r.packageId}</b> · {r.bv} BV · expected <b>{money(r.expectedAmount)}</b> · paid <b className={mismatch ? 'text-red-600' : ''}>{money(r.amountPaid)}</b>{mismatch && <Badge variant="destructive" className="ml-2">Amount differs</Badge>}</p>
                      <p className="text-xs text-muted-foreground">Paid {when(r.paidAt)} · submitted {when(r.submittedAt)}{waiting ? ` (${ageHours(r.submittedAt)}h ago)` : ''}{r.addedBy ? ' · submitted by their sponsor' : ''}{r.rejectionReason ? ` · Reason: ${r.rejectionReason}` : ''}</p>
                    </div>
                    {waiting && (
                      <div className="flex w-full gap-2 lg:w-auto">
                        <Button className="flex-1 bg-emerald-700 text-white hover:bg-emerald-800 lg:flex-none" disabled={working === r.orderId} onClick={() => decide(r, 'verified')}><CheckCircle2 className="mr-2 h-4 w-4" />Verify</Button>
                        <Button variant="destructive" className="flex-1 lg:flex-none" disabled={working === r.orderId} onClick={() => decide(r, 'rejected')}><XCircle className="mr-2 h-4 w-4" />Reject</Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
            {rows.length < total && <Button variant="outline" className="w-full" disabled={more} onClick={loadMore}>{more ? <Loader2 className="h-4 w-4 animate-spin" /> : `Load more (${total - rows.length} left)`}</Button>}
          </div>
        )}
      </section>
    </div>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Clock, Loader2, Minus, Plus, Repeat, Trash2, XCircle } from 'lucide-react';
import { useAuth, useUser, useFirestore, useDoc, useMemoFirebase, doc, apiRequest } from '@/lib/app-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { ShotAdder, ShotPicker, uploadPaymentShot } from '@/components/payment/PaymentShot';
import { useCart } from '@/lib/cart';
import { isActivated } from '@/lib/activation';
import { REPURCHASE_LEVEL_RATES } from '@/lib/mlm-constants';
import { ContactUs, PaymentInstructions } from '@/components/payment/PaymentInstructions';

const money = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const localNow = () => { const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };

export default function RepurchasePage() {
  const auth = useAuth();
  const { user } = useUser(auth);
  const db = useFirestore();
  const { toast } = useToast();
  const { items, hydrated, subtotal, totalBv, setQty, remove, clear } = useCart();
  const ref = useMemoFirebase(() => (user && db ? doc(db, 'distributors', user.uid) : null), [db, user?.uid]);
  const { data: me } = useDoc(ref);
  const [latest, setLatest] = useState<any>(undefined);
  const [busy, setBusy] = useState(false);
  const [shot, setShot] = useState<File | null>(null);
  const [form, setForm] = useState({ utr: '', amountPaid: '', paidAt: localNow(), payerName: '' });

  const loadLatest = useCallback(() => apiRequest('/api/repurchase').then((r) => setLatest(r.data || null)).catch(() => setLatest(null)), []);
  useEffect(() => { if (!user) return; loadLatest(); const t = setInterval(loadLatest, 60_000); return () => clearInterval(t); }, [user, loadLatest]);

  async function submit() {
    setBusy(true);
    try {
      const r = await apiRequest('/api/repurchase', 'POST', { items: items.map((i) => ({ id: i.id, qty: i.qty })), utr: form.utr, amountPaid: Number(form.amountPaid), paidAt: new Date(form.paidAt).toISOString(), payerName: form.payerName });
      setLatest(r.data); clear();
      if (shot) { const err = await uploadPaymentShot(r.data.orderId, shot); if (err) toast({ variant: 'destructive', title: 'Screenshot not uploaded', description: `${err} Your payment is submitted; you can add the screenshot again below.` }); setShot(null); await loadLatest(); }
      toast({ title: 'Repurchase submitted', description: 'We will verify your payment within 12-24 hours.' });
    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not submit', description: e.message }); }
    finally { setBusy(false); }
  }

  if (!me || latest === undefined || !hydrated) return <div className="flex min-h-[40vh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  if (!isActivated(me)) return <div className="mx-auto max-w-xl py-10 text-center"><p className="text-lg font-semibold">Activate your account first</p><p className="mt-1 text-sm text-muted-foreground">Repurchase is available once your account is activated.</p><Button asChild className="mt-4"><Link href="/dashboard/activate">Activate now</Link></Button></div>;

  const waiting = latest?.status === 'submitted';
  const canPay = items.length > 0 && totalBv > 0 && !waiting;

  return (
    <div className="mx-auto max-w-3xl space-y-5 py-2 sm:py-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-headline font-bold sm:text-4xl"><Repeat className="h-7 w-7 text-primary" />Repurchase</h1>
        <p className="mt-2 text-sm text-muted-foreground">Buy products again and your sponsor line earns commission on the BV, up to 10 levels ({REPURCHASE_LEVEL_RATES.map((r) => `${Math.round(r * 100)}%`).join(', ')}). Pay by QR; the Super Admin verifies it within 12-24 hours.</p>
      </div>

      {waiting && (
        <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-100">
          <p className="flex items-center gap-2 font-semibold"><Clock className="h-4 w-4" />Repurchase submitted: verification in progress</p>
          <p className="text-sm">Transaction ID <b>{latest.utr}</b> · {money(latest.amountPaid)} · {latest.bv} BV · submitted {new Date(latest.submittedAt).toLocaleString('en-IN')}. This page updates automatically.</p>
          <ShotAdder orderId={latest.orderId} hasProof={latest.hasProof} onUploaded={loadLatest} />
          <ContactUs txn={latest.utr} topic="my repurchase payment" />
        </div>
      )}
      {latest?.status === 'paid' && <div className="flex gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />Your last repurchase ({latest.bv} BV) was verified. Thank you!</div>}
      {latest?.status === 'rejected' && <div className="space-y-2"><div className="flex gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/30 dark:text-red-200"><XCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>Your last repurchase payment could not be verified{latest.rejectionReason ? `: ${latest.rejectionReason}` : '.'} You can submit again.</span></div><ContactUs txn={latest.utr} topic="my repurchase payment" /></div>}

      <Card>
        <CardHeader><CardTitle className="text-lg">Your products</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {items.length === 0 ? (
            <div className="py-6 text-center"><p className="text-muted-foreground">Your cart is empty.</p><Button asChild className="mt-3"><Link href="/shop">Browse products</Link></Button></div>
          ) : (
            <>
              <ul className="divide-y">
                {items.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div className="min-w-0"><p className="truncate font-medium">{i.name}</p><p className="text-xs text-muted-foreground">{money(i.price)} each · {i.bv} BV each</p></div>
                    <div className="flex items-center gap-1">
                      <Button type="button" variant="outline" size="icon" className="h-10 w-10" disabled={waiting || i.qty <= 1} onClick={() => setQty(i.id, i.qty - 1)} aria-label={`Decrease ${i.name}`}><Minus className="h-3 w-3" /></Button>
                      <span className="w-8 text-center tabular-nums">{i.qty}</span>
                      <Button type="button" variant="outline" size="icon" className="h-10 w-10" disabled={waiting} onClick={() => setQty(i.id, i.qty + 1)} aria-label={`Increase ${i.name}`}><Plus className="h-3 w-3" /></Button>
                      <Button type="button" variant="ghost" size="icon" className="h-10 w-10 text-muted-foreground" disabled={waiting} onClick={() => remove(i.id)} aria-label={`Remove ${i.name}`}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                    <p className="w-full text-right text-sm font-semibold tabular-nums sm:w-auto">{money(i.price * i.qty)}</p>
                  </li>
                ))}
              </ul>
              <div className="flex justify-between border-t pt-3 text-base font-semibold"><span>Total to pay</span><span className="tabular-nums">{money(subtotal)}</span></div>
              <div className="flex justify-between text-sm text-muted-foreground"><span>Repurchase BV</span><span className="tabular-nums">{totalBv.toLocaleString('en-IN')} BV</span></div>
              {totalBv <= 0 && <p className="text-xs text-destructive">These products carry no BV, so they cannot be repurchased here.</p>}
            </>
          )}
        </CardContent>
      </Card>

      {canPay && (
        <Card>
          <CardHeader><CardTitle className="text-lg">Pay {money(subtotal)}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <PaymentInstructions />
            <p className="font-semibold">Enter your payment details</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="rp-utr">Transaction ID / UTR</Label><Input id="rp-utr" value={form.utr} onChange={(e) => setForm({ ...form, utr: e.target.value })} placeholder="e.g. 412345678901" className="font-mono uppercase" /></div>
              <div className="space-y-1.5"><Label htmlFor="rp-amt">Amount paid (₹)</Label><Input id="rp-amt" type="number" min="0" value={form.amountPaid} onChange={(e) => setForm({ ...form, amountPaid: e.target.value })} placeholder={String(subtotal)} /></div>
              <div className="space-y-1.5"><Label htmlFor="rp-when">Date & time of payment</Label><Input id="rp-when" type="datetime-local" max={localNow()} value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} /></div>
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="rp-payer">Paid from (name or UPI ID)</Label><Input id="rp-payer" value={form.payerName} onChange={(e) => setForm({ ...form, payerName: e.target.value })} /></div>
              <div className="sm:col-span-2"><ShotPicker file={shot} onFile={setShot} label="Payment screenshot (optional, helps us verify faster)" /></div>
            </div>
            <Button className="h-12 w-full" disabled={busy || !form.utr.trim() || !Number(form.amountPaid) || !form.payerName.trim()} onClick={submit}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Submit payment for verification'}</Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

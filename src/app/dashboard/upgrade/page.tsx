'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { isPlanFilled } from '@/lib/bv-plan';
import { PaymentInstructions } from '@/components/payment/PaymentInstructions';

const money = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const localNow = () => { const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
type Plan = { id: string; name: string; bv: number; price: number; cappingInr?: number };

export default function UpgradePage() {
  const auth = useAuth();
  const { user } = useUser(auth);
  const db = useFirestore();
  const { toast } = useToast();
  const { items, hydrated, subtotal, totalBv, setQty, remove, clear } = useCart();
  const ref = useMemoFirebase(() => (user && db ? doc(db, 'distributors', user.uid) : null), [db, user?.uid]);
  const { data: me } = useDoc(ref);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [target, setTarget] = useState('');
  const [latest, setLatest] = useState<any>(undefined);
  const [busy, setBusy] = useState(false);
  const [shot, setShot] = useState<File | null>(null);
  const [form, setForm] = useState({ utr: '', amountPaid: '', paidAt: localNow(), payerName: '' });

  const loadLatest = useCallback(() => apiRequest('/api/payments/upgrade').then((r) => setLatest(r.data || null)).catch(() => setLatest(null)), []);
  useEffect(() => { apiRequest('/api/packages').then((r) => setPlans(r.data || [])).catch(() => setPlans([])); }, []);
  useEffect(() => { if (!user) return; loadLatest(); const t = setInterval(loadLatest, 60_000); return () => clearInterval(t); }, [user, loadLatest]);

  const current = plans.find((p) => p.id === (me as any)?.packageId);
  const higher = useMemo(() => (current ? plans.filter((p) => p.bv > current.bv) : []), [plans, current]);
  const plan = higher.find((p) => p.id === target);
  const diffBv = plan && current ? plan.bv - current.bv : 0;
  const diffPrice = plan && current ? Math.round((plan.price - current.price) * 100) / 100 : 0;
  const waiting = latest?.status === 'submitted';
  const filled = Boolean(plan) && isPlanFilled({ bv: diffBv }, totalBv);

  async function submit() {
    setBusy(true);
    try {
      const r = await apiRequest('/api/payments/upgrade', 'POST', { packageId: target, items: items.map((i) => ({ id: i.id, qty: i.qty })), utr: form.utr, amountPaid: Number(form.amountPaid), paidAt: new Date(form.paidAt).toISOString(), payerName: form.payerName });
      setLatest(r.data); clear();
      if (shot) { const err = await uploadPaymentShot(r.data.orderId, shot); if (err) toast({ variant: 'destructive', title: 'Screenshot not uploaded', description: `${err} Your payment is submitted; you can add the screenshot again below.` }); setShot(null); await loadLatest(); }
      toast({ title: 'Upgrade submitted', description: 'We will verify your payment within 12-24 hours.' });
    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not submit', description: e.message }); }
    finally { setBusy(false); }
  }

  if (!me || latest === undefined || !hydrated || !plans.length) return <div className="flex min-h-[40vh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  if (!isActivated(me)) return <div className="mx-auto max-w-xl py-10 text-center"><p className="text-lg font-semibold">Activate your account first</p><p className="mt-1 text-sm text-muted-foreground">You can upgrade once your first plan is active.</p><Button asChild className="mt-4"><Link href="/dashboard/activate">Activate now</Link></Button></div>;
  if (!current) return <div className="mx-auto max-w-xl py-10 text-center"><p className="text-lg font-semibold">No plan to upgrade</p><p className="mt-1 text-sm text-muted-foreground">Only members who bought a plan can upgrade it.</p></div>;

  return (
    <div className="mx-auto max-w-3xl space-y-5 py-2 sm:py-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-headline font-bold sm:text-4xl"><Repeat className="h-7 w-7 text-primary" />Upgrade plan</h1>
        <p className="mt-2 text-sm text-muted-foreground">You are on <b>{current.name}</b> ({money(current.price)}{current.cappingInr ? `, payout capping ${money(current.cappingInr)}` : ''}). Pay only the difference to move to a higher plan. The higher capping applies from the next 12 noon / 12 midnight payout, and the extra BV counts for your sponsor and your upline like a new purchase.</p>
      </div>

      {waiting && <div className="space-y-1 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900"><p className="flex items-center gap-2 font-semibold"><Clock className="h-4 w-4" />Upgrade submitted: verification in progress</p><p className="text-sm">Transaction ID <b>{latest.utr}</b> · {money(latest.amountPaid)} · {latest.fromPackageId} to {latest.packageId}.</p><ShotAdder orderId={latest.orderId} hasProof={latest.hasProof} onUploaded={loadLatest} /></div>}
      {latest?.status === 'paid' && <div className="flex gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900"><CheckCircle2 className="mt-0.5 h-4 w-4" />Your last upgrade ({latest.fromPackageId} to {latest.packageId}) was verified.</div>}
      {latest?.status === 'rejected' && <div className="flex gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800"><XCircle className="mt-0.5 h-4 w-4" />Your last upgrade payment was rejected{latest.rejectionReason ? `: ${latest.rejectionReason}` : ''}. You can submit it again.</div>}

      {!higher.length ? <p className="rounded-xl border p-4 text-sm text-muted-foreground">You are already on the highest plan.</p> : (
        <Card>
          <CardHeader><CardTitle className="text-lg">1. Choose the plan</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">{higher.map((p) => <Button key={p.id} type="button" variant={target === p.id ? 'default' : 'outline'} disabled={waiting} onClick={() => setTarget(p.id)}>{p.name} · {money(p.price)}</Button>)}</div>
            {plan && <p className="text-sm">You pay <b>{money(diffPrice)}</b> and choose products worth <b>{diffBv - 10} to {diffBv} BV</b>. New capping: <b>{plan.cappingInr ? money(plan.cappingInr) : 'none'}</b> per payout.</p>}
          </CardContent>
        </Card>
      )}

      {plan && (
        <Card>
          <CardHeader><CardTitle className="text-lg">2. Your products</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {items.length === 0 ? <div className="py-6 text-center"><p className="text-muted-foreground">Your cart is empty.</p><Button asChild className="mt-3"><Link href="/shop">Browse products</Link></Button></div> : (
              <>
                <ul className="divide-y">{items.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div className="min-w-0"><p className="truncate font-medium">{i.name}</p><p className="text-xs text-muted-foreground">{i.bv} BV each</p></div>
                    <div className="flex items-center gap-1">
                      <Button type="button" variant="outline" size="icon" className="h-10 w-10" disabled={waiting || i.qty <= 1} onClick={() => setQty(i.id, i.qty - 1)} aria-label={`Decrease ${i.name}`}><Minus className="h-3 w-3" /></Button>
                      <span className="w-8 text-center tabular-nums">{i.qty}</span>
                      <Button type="button" variant="outline" size="icon" className="h-10 w-10" disabled={waiting} onClick={() => setQty(i.id, i.qty + 1)} aria-label={`Increase ${i.name}`}><Plus className="h-3 w-3" /></Button>
                      <Button type="button" variant="ghost" size="icon" className="h-10 w-10" disabled={waiting} onClick={() => remove(i.id)} aria-label={`Remove ${i.name}`}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  </li>))}</ul>
                <div className="flex justify-between border-t pt-3 text-sm"><span>Cart BV</span><span className={`font-semibold tabular-nums ${filled ? 'text-emerald-600' : 'text-destructive'}`}>{totalBv.toLocaleString('en-IN')} BV {filled ? '✓' : `(need ${diffBv - 10}–${diffBv})`}</span></div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {plan && filled && !waiting && (
        <Card>
          <CardHeader><CardTitle className="text-lg">3. Pay {money(diffPrice)}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <PaymentInstructions />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="up-utr">Transaction ID / UTR</Label><Input id="up-utr" value={form.utr} onChange={(e) => setForm({ ...form, utr: e.target.value })} /></div>
              <div className="space-y-1.5"><Label htmlFor="up-amt">Amount paid (₹)</Label><Input id="up-amt" type="number" min="0" value={form.amountPaid} onChange={(e) => setForm({ ...form, amountPaid: e.target.value })} placeholder={String(diffPrice)} /></div>
              <div className="space-y-1.5"><Label htmlFor="up-when">Date & time of payment</Label><Input id="up-when" type="datetime-local" max={localNow()} value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} /></div>
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="up-payer">Paid from (name or UPI ID)</Label><Input id="up-payer" value={form.payerName} onChange={(e) => setForm({ ...form, payerName: e.target.value })} /></div>
              <div className="sm:col-span-2"><ShotPicker file={shot} onFile={setShot} label="Payment screenshot (optional, helps us verify faster)" /></div>
            </div>
            <Button className="h-12 w-full" disabled={busy || !form.utr.trim() || !Number(form.amountPaid) || !form.payerName.trim()} onClick={submit}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Submit payment for verification'}</Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

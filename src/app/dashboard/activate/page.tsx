'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { isValidPhoneNumber } from 'react-phone-number-input';
import { CheckCircle2, CreditCard, FileCheck2, Loader2, Phone, Rocket } from 'lucide-react';
import { useAuth, useUser, useFirestore, useDoc, useCollection, useMemoFirebase, doc, query, collection, where, apiRequest } from '@/lib/app-auth';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PhoneInput } from '@/components/ui/phone-input';
import { useToast } from '@/hooks/use-toast';
import { useCart } from '@/lib/cart';
import { isPlanFilled } from '@/lib/bv-plan';
import { isActivated } from '@/lib/activation';
import { razorpayContact } from '@/lib/razorpay-contact';

const PlanPickerDialog = dynamic(() => import('@/components/store/PlanPickerDialog').then((m) => m.PlanPickerDialog), { ssr: false });
const PAID_KEY = 'sjapl_activation_payment';

function Step({ n, done, icon: Icon, title, children }: { n: number; done: boolean; icon: typeof Phone; title: string; children: React.ReactNode }) {
  return (
    <Card className={done ? 'border-primary/40 bg-primary/5' : undefined}>
      <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-3">
        <span className={`grid h-9 w-9 place-items-center rounded-full text-sm font-bold ${done ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}>{done ? <CheckCircle2 className="h-5 w-5" /> : n}</span>
        <CardTitle className="flex items-center gap-2 text-lg"><Icon className="h-4 w-4 text-primary" />{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">{children}</CardContent>
    </Card>
  );
}

export default function ActivatePage() {
  const auth = useAuth();
  const { user } = useUser(auth);
  const db = useFirestore();
  const router = useRouter();
  const { toast } = useToast();
  const { items, totalBv, plan: cartPlan, clear: clearCart } = useCart();

  const distributorRef = useMemoFirebase(() => (user && db ? doc(db, 'distributors', user.uid) : null), [db, user?.uid]);
  const { data: distributor } = useDoc(distributorRef);
  const kycQuery = useMemoFirebase(() => (db && user ? query(collection(db, 'kycSubmissions'), where('distributorId', '==', user.uid)) : null), [db, user?.uid]);
  const { data: submissions } = useCollection(kycQuery, 'kyc');
  const latest: any = submissions?.[0];
  const docsDone = Boolean(latest?.idProof && latest?.addressProof && latest?.selfie);

  const [phone, setPhone] = useState('');
  const [packages, setPackages] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [paid, setPaid] = useState<{ orderId: string; packageId: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { try { const saved = JSON.parse(localStorage.getItem(PAID_KEY) || 'null'); if (saved?.orderId) setPaid(saved); const p = localStorage.getItem('sjapl_activation_phone'); if (p) setPhone(p); } catch { /* storage blocked */ } }, []);
  useEffect(() => { try { localStorage.setItem('sjapl_activation_phone', phone); } catch { /* ignore */ } }, [phone]);
  useEffect(() => { fetch('/api/packages').then((r) => r.json()).then((r) => setPackages(r.data || [])).catch(() => toast({ variant: 'destructive', title: 'Could not load plans' })); }, [toast]);
  useEffect(() => { if (distributor && isActivated(distributor)) router.replace('/dashboard'); }, [distributor, router]);

  const phoneOk = isValidPhoneNumber(phone || '');
  const planOk = Boolean(paid);
  const ready = phoneOk && planOk && docsDone;

  async function payNow() {
    if (!selected || !isPlanFilled(selected, totalBv)) return;
    setPickerOpen(false); setBusy(true);
    try {
      const order = await apiRequest('/api/network/activate/order', 'POST', { packageId: selected.id, items: items.map((i) => ({ id: i.id, qty: i.qty })) });
      if (!order.success || !order.orderId) throw new Error(order.error || 'Payment order was not created.');
      await new Promise<void>((resolve, reject) => {
        const open = () => {
          const Checkout = (window as any).Razorpay;
          if (!Checkout) return reject(new Error('Payment checkout could not be loaded. Please try again.'));
          new Checkout({
            key: order.keyId, amount: order.amount, currency: order.currency, name: 'Shri Jaya Ayur Neuro', description: `${selected.name} activation`, order_id: order.orderId,
            prefill: { name: distributor?.name, email: user?.email, ...(phoneOk ? { contact: razorpayContact(phone) } : {}) }, theme: { color: '#21c45d' },
            handler: async (response: any) => {
              try {
                const v = await fetch('/api/razorpay/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(response) });
                const r = await v.json(); if (!v.ok) throw new Error(r.error || 'Payment verification failed.');
                resolve();
              } catch (e) { reject(e); }
            },
            modal: { ondismiss: () => reject(new Error('Payment was cancelled.')) },
          }).open();
        };
        if ((window as any).Razorpay) open();
        else { const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.onload = open; s.onerror = () => reject(new Error('Could not load Razorpay checkout.')); document.body.appendChild(s); }
      });
      const record = { orderId: order.orderId, packageId: selected.id };
      setPaid(record);
      try { localStorage.setItem(PAID_KEY, JSON.stringify(record)); } catch { /* ignore */ }
      toast({ title: 'Payment received', description: 'Now upload your documents to finish activation.' });
    } catch (e: any) { toast({ variant: 'destructive', title: 'Payment unsuccessful', description: e.message }); }
    finally { setBusy(false); }
  }

  async function activate() {
    if (!paid) return;
    setBusy(true);
    try {
      await apiRequest('/api/network/activate', 'POST', { phone, paymentOrderId: paid.orderId, packageId: paid.packageId });
      try { localStorage.removeItem(PAID_KEY); localStorage.removeItem('sjapl_activation_phone'); } catch { /* ignore */ }
      clearCart();
      toast({ title: 'Account activated', description: 'Your referral links are now unlocked.' });
      router.push('/dashboard');
    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not activate', description: e.message }); setBusy(false); }
  }

  if (!distributor) return <div className="flex min-h-[50vh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;

  return (
    <div className="mx-auto max-w-2xl space-y-5 py-8">
      <div><h1 className="text-3xl font-headline font-bold">Activate your account</h1><p className="mt-1 text-sm text-muted-foreground">Enter your phone number, buy a plan and upload your documents to unlock your referral links and start earning.</p></div>

      <Step n={1} done={phoneOk} icon={Phone} title="Your phone number">
        <PhoneInput value={phone} onChange={setPhone} />
        <p className="text-xs text-muted-foreground">Up to 5 accounts can use the same number.</p>
        {phone && !phoneOk && <p className="text-xs text-destructive">Enter a valid phone number.</p>}
      </Step>

      <Step n={2} done={planOk} icon={CreditCard} title="Buy a plan">
        {planOk ? <p className="text-sm font-medium text-primary">Plan paid. You can finish the remaining steps.</p> : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {packages.map((pkg) => (
                <button key={pkg.id} type="button" onClick={() => { if (cartPlan?.id !== pkg.id) clearCart(); setSelected(pkg); setPickerOpen(true); }} className={`rounded-xl border-2 p-4 text-left transition ${selected?.id === pkg.id ? 'border-primary bg-primary/5' : 'border-muted hover:border-primary/30'}`}>
                  <p className="font-bold text-primary">{pkg.name}</p>
                  <p className="font-mono-data text-xl font-bold">₹{Number(pkg.price).toLocaleString('en-IN')}</p>
                  <Badge variant="secondary">{pkg.bv} BV</Badge>
                </button>
              ))}
            </div>
            {selected && <Button type="button" variant="outline" className="w-full" onClick={() => setPickerOpen(true)}>{isPlanFilled(selected, totalBv) ? `Products selected (${totalBv} BV), edit` : `Choose products for ${selected.name}`}</Button>}
            {selected && <PlanPickerDialog plan={selected} open={pickerOpen} onOpenChange={setPickerOpen} onConfirm={payNow} busy={busy} />}
            <Button className="w-full gap-2" disabled={busy || !selected || !isPlanFilled(selected, totalBv)} onClick={payNow}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <><CreditCard className="h-4 w-4" />Pay securely</>}</Button>
          </>
        )}
      </Step>

      <Step n={3} done={docsDone} icon={FileCheck2} title="Upload KYC documents">
        {docsDone ? <p className="text-sm font-medium text-primary">All 3 documents are uploaded.</p> : (
          <>
            <p className="text-sm text-muted-foreground">ID proof, address proof and a live selfie. When you are done, come back to this page to finish.</p>
            <Button asChild variant="outline" className="w-full"><Link href="/dashboard/kyc">Upload documents</Link></Button>
          </>
        )}
      </Step>

      <Button size="lg" className="h-12 w-full gap-2 font-semibold" disabled={!ready || busy} onClick={activate}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <><Rocket className="h-5 w-5" />Activate my account</>}</Button>
    </div>
  );
}

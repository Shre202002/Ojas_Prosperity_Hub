'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { isValidPhoneNumber } from 'react-phone-number-input';
import { ArrowLeft, ArrowRight, CheckCircle2, Clock, ImagePlus, Loader2, Lock, MessageCircle, PhoneCall, Rocket, XCircle } from 'lucide-react';
import { useAuth, useUser, useFirestore, useDoc, useCollection, useMemoFirebase, doc, query, collection, where, apiRequest } from '@/lib/app-auth';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PhoneInput } from '@/components/ui/phone-input';
import { useToast } from '@/hooks/use-toast';
import { useCart } from '@/lib/cart';
import { isPlanFilled } from '@/lib/bv-plan';
import { isActivated } from '@/lib/activation';
import { SITE, whatsappLink } from '@/lib/site-config';
import { useActivationWatcher } from '@/lib/use-activation-watcher';
import { useCompanyPayment, useCompanyQr } from '@/lib/use-company-qr';
import { KycFlow } from '@/components/kyc/KycFlow';
import { Celebration } from '@/components/activation/Celebration';
import { shrinkImage } from '@/lib/upload-utils';

const PlanPickerDialog = dynamic(() => import('@/components/store/PlanPickerDialog').then((m) => m.PlanPickerDialog), { ssr: false });
const money = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const localNow = () => { const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
const STEPS = ['Phone', 'UPI', 'Plan', 'Pay', 'KYC', 'Verify', 'Done'] as const;
const SHOT_TYPES = 'image/jpeg,image/png,image/webp,application/pdf';

/** Numbered progress bar: finished steps are ticked, the current one is highlighted. */
function Stepper({ step }: { step: number }) {
  return (
    <ol className="flex items-center justify-between gap-1" aria-label="Activation progress">
      {STEPS.map((label, i) => {
        const n = i + 1, done = n < step, now = n === step;
        return (
          <li key={label} className="flex min-w-0 flex-1 flex-col items-center gap-1" aria-current={now ? 'step' : undefined}>
            <span className={`grid h-8 w-8 place-items-center rounded-full border-2 text-xs font-bold ${done ? 'border-primary bg-primary text-primary-foreground' : now ? 'border-primary text-primary' : 'border-muted text-muted-foreground'}`}>{done ? <CheckCircle2 className="h-4 w-4" /> : n}</span>
            <span className={`truncate text-[11px] ${now ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function CopyRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const [done, setDone] = useState(false);
  const copy = () => { navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => undefined); };
  return (
    <div className="flex items-center justify-between gap-2 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex min-w-0 items-center gap-2"><b className={`break-all text-right ${mono ? 'font-mono' : ''}`}>{value}</b><button type="button" onClick={copy} className="h-9 shrink-0 rounded border px-3 text-[11px] font-semibold">{done ? 'Copied' : 'Copy'}</button></span>
    </div>
  );
}

/** Separate "Contact us" button (WhatsApp chat with a prefilled message) plus a Call button; each shows only if its number is configured. */
function ContactUs({ txn }: { txn?: string }) {
  const wa = whatsappLink(`Hello, I need help with my activation payment${txn ? ` (Transaction ID ${txn})` : ''}.`);
  if (!wa && !SITE.phone) return null;
  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
      {wa && <Button asChild className="h-11 gap-2 bg-emerald-600 text-white hover:bg-emerald-700"><a href={wa} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-4 w-4" />Contact us</a></Button>}
      {SITE.phone && <Button asChild variant="outline" className="h-11 gap-2"><a href={`tel:${SITE.phone.replace(/\s/g, '')}`}><PhoneCall className="h-4 w-4" />Call {SITE.phone}</a></Button>}
    </div>
  );
}

/** Small file picker for the optional payment screenshot. */
function ShotPicker({ file, onFile, label }: { file: File | null; onFile: (f: File | null) => void; label: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="shot">{label}</Label>
      <Input id="shot" type="file" accept={SHOT_TYPES} onChange={async (e) => { const picked = e.target.files?.[0]; onFile(picked ? await shrinkImage(picked) : null); }} />
      {file && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><ImagePlus className="h-3.5 w-3.5" />{file.name}</p>}
    </div>
  );
}

function ActivateContent() {
  const auth = useAuth();
  const { user } = useUser(auth);
  const db = useFirestore();
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();
  const { items, totalBv, plan: cartPlan, clear: clearCart } = useCart();

  const memberId = params.get('member') || '';
  const target = memberId || user?.uid || '';
  const forMember = Boolean(memberId && memberId !== user?.uid);

  const distributorRef = useMemoFirebase(() => (db && target ? doc(db, 'distributors', target) : null), [db, target]);
  const [refreshTick, setRefreshTick] = useState(0);
  const { data: distributor } = useDoc(distributorRef, refreshTick);
  const kycQuery = useMemoFirebase(() => (db && target ? query(collection(db, 'kycSubmissions'), where('distributorId', '==', target)) : null), [db, target]);
  const { data: submissions, loading: kycLoading } = useCollection(kycQuery, 'kyc');
  const latest: any = submissions?.[0];
  const docsDone = Boolean(latest?.idProof && latest?.addressProof && latest?.selfie);

  const { url: qrUrl, failed: qrFailed } = useCompanyQr();
  const pay_to = useCompanyPayment();
  const [phone, setPhone] = useState('');
  const [payoutUpi, setPayoutUpi] = useState('');
  const [packages, setPackages] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pay, setPay] = useState<any>(undefined); // undefined = loading, null = nothing submitted yet
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ utr: '', paidAt: localNow(), payerName: '' });
  const [shot, setShot] = useState<File | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const wasActive = useRef<boolean | null>(null);

  const phoneKey = `sjapl_activation_phone_${target}`;
  useEffect(() => { try { const p = localStorage.getItem(phoneKey); if (p) setPhone(p); } catch { /* storage blocked */ } }, [phoneKey]);
  useEffect(() => { if (!target) return; try { localStorage.setItem(phoneKey, phone); } catch { /* ignore */ } }, [phone, phoneKey, target]);
  useEffect(() => { fetch('/api/packages').then((r) => r.json()).then((r) => setPackages(r.data || [])).catch(() => toast({ variant: 'destructive', title: 'Could not load plans' })); }, [toast]);

  const loadPay = useCallback(() => apiRequest(`/api/payments/qr${forMember ? `?memberId=${encodeURIComponent(memberId)}` : ''}`).then((r) => setPay(r.data || null)).catch(() => setPay(null)), [forMember, memberId]);
  useEffect(() => { if (!user) return; loadPay(); const t = setInterval(loadPay, 60_000); return () => clearInterval(t); }, [user, loadPay]);

  const activeNow = Boolean(distributor && isActivated(distributor));
  // Opened on an account that is already active: nothing to do here, leave. Activated while this page is open: celebrate instead.
  useEffect(() => {
    if (!distributor) return;
    if (wasActive.current === null) wasActive.current = activeNow;
    if (!activeNow) return;
    if (wasActive.current) router.replace(forMember ? '/dashboard/network' : '/dashboard'); else setStep(7);
  }, [distributor, activeNow, router, forMember]);
  // Pick the starting step once, from what is already saved on the server: a returning member lands where they stopped.
  useEffect(() => {
    if (step !== null || !distributor || pay === undefined || kycLoading) return;
    if (activeNow) return;
    setStep(pay && pay.status !== 'rejected' ? (docsDone ? 6 : 5) : 1);
  }, [step, distributor, pay, kycLoading, activeNow, docsDone]);

  // Activation is automatic: once the payment is verified and the documents are in, the server activates the account. Keep checking while waiting.
  useActivationWatcher(Boolean(distributor && !activeNow), () => setRefreshTick((t) => t + 1), forMember ? memberId : undefined);
  const phoneOk = isValidPhoneNumber(phone || '');
  const upiOk = /^[\w.\-]{2,256}@[A-Za-z]{2,64}$/.test(payoutUpi.trim());
  const verified = pay?.status === 'paid';
  const ready = phoneOk && verified && docsDone;
  const planReady = selected && isPlanFilled(selected, totalBv);
  const token = () => localStorage.getItem('sjapl_session_token') || '';

  /** Sends the optional screenshot for an already submitted payment. Returns false (after telling the member) if it failed. */
  async function sendShot(orderId: string, file: File) {
    try {
      const body = new FormData(); body.append('orderId', orderId); body.append('file', file);
      const res = await fetch('/api/payments/proof', { method: 'POST', headers: { Authorization: `Bearer ${token()}` }, body });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'Upload failed.');
      return true;
    } catch (e: any) { toast({ variant: 'destructive', title: 'Screenshot not uploaded', description: `${e.message} Your payment is submitted; you can add the screenshot again on the next screen.` }); return false; }
  }

  async function submitPayment() {
    if (!planReady) return;
    setBusy(true);
    try {
      // The amount is always the price of the chosen plan (the field is locked).
      const r = await apiRequest('/api/payments/qr', 'POST', { packageId: selected.id, items: items.map((i) => ({ id: i.id, qty: i.qty })), memberId: forMember ? memberId : undefined, phone, payoutUpi: payoutUpi.trim(), utr: form.utr, amountPaid: Number(selected.price), paidAt: new Date(form.paidAt).toISOString(), payerName: form.payerName });
      setPay(r.data); clearCart();
      if (shot) { await sendShot(r.data.orderId, shot); setShot(null); await loadPay(); }
      toast({ title: 'Payment submitted', description: 'We will verify it within 12-24 hours. Upload your documents meanwhile.' });
      setStep(docsDone ? 6 : 5);
    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not submit', description: e.message }); }
    finally { setBusy(false); }
  }

  async function addShot() {
    if (!pay || !shot) return;
    setBusy(true);
    if (await sendShot(pay.orderId, shot)) { setShot(null); await loadPay(); toast({ title: 'Screenshot uploaded' }); }
    setBusy(false);
  }

  async function activate() {
    if (!pay) return;
    setBusy(true);
    try {
      await apiRequest('/api/network/activate', 'POST', { phone, paymentOrderId: pay.orderId, packageId: pay.packageId, memberId: forMember ? memberId : undefined });
      try { localStorage.removeItem(phoneKey); } catch { /* ignore */ }
      wasActive.current = false; setRefreshTick((t) => t + 1); setStep(7);
    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not activate', description: e.message }); }
    finally { setBusy(false); }
  }

  if (!distributor || pay === undefined || (step === null && !activeNow)) return <div className="flex min-h-[50vh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  if (step === null) return null; // already active: redirecting

  const kycHref = `/dashboard/kyc/member?uid=${memberId}&name=${encodeURIComponent(distributor.name || '')}&next=${encodeURIComponent(`/dashboard/activate?member=${memberId}`)}`;
  const submittedAt = pay?.submittedAt ? new Date(pay.submittedAt).toLocaleString('en-IN') : '';
  const planName = packages.find((p) => p.id === (pay?.packageId || distributor.packageId))?.name;
  const nav = (back: number | null, next: (() => void) | null, ok: boolean) => (
    <div className="flex gap-3 pt-2">
      {back !== null && <Button type="button" variant="outline" className="h-11 gap-2" onClick={() => setStep(back)} disabled={busy}><ArrowLeft className="h-4 w-4" />Back</Button>}
      {next && <Button type="button" className="h-11 flex-1 gap-2 font-semibold sm:flex-none sm:px-8" disabled={!ok || busy} onClick={next}>Continue<ArrowRight className="h-4 w-4" /></Button>}
    </div>
  );

  if (step === 7) return <div className="mx-auto max-w-2xl py-4 sm:py-10"><Celebration name={distributor.name} planName={planName} kycStatus={latest?.status || distributor.kycStatus} forMember={forMember} /></div>;

  return (
    <div className="mx-auto max-w-2xl space-y-5 py-2 sm:py-8">
      <div>
        <h1 className="text-2xl font-headline font-bold sm:text-3xl">{forMember ? `Activate ${distributor.name}` : 'Activate your account'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">Follow the steps one by one. Payments are verified by our team within 12-24 hours; you can upload documents while you wait.</p>
      </div>
      <Stepper step={step} />
      {step <= 4 && pay?.status === 'rejected' && <div className="flex gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/30 dark:text-red-200"><XCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>Your last payment could not be verified{pay.rejectionReason ? `: ${pay.rejectionReason}` : '.'} Please check the details and submit again, or contact us.<span className="mt-2 block"><ContactUs txn={pay.utr} /></span></span></div>}

      <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-sm sm:p-6">
        {step === 1 && (
          <>
            <h2 className="font-headline text-xl font-bold">Your phone number</h2>
            <PhoneInput value={phone} onChange={setPhone} />
            <p className="text-xs text-muted-foreground">Up to 5 accounts can use the same number. It is used to activate your account.</p>
            {phone && !phoneOk && <p className="text-xs text-destructive">Enter a valid phone number.</p>}
            {nav(null, () => setStep(2), phoneOk)}
          </>
        )}

        {step === 2 && (
          <>
            <h2 className="font-headline text-xl font-bold">UPI ID for your payouts</h2>
            <div className="space-y-1.5"><Label htmlFor="payout-upi">UPI ID</Label><Input id="payout-upi" autoCapitalize="none" value={payoutUpi} onChange={(e) => setPayoutUpi(e.target.value)} placeholder="yourname@bank" />
              <p className="text-xs text-muted-foreground">Your earnings are sent to this UPI ID automatically at 12 noon and 12 midnight. You can change it later in your Profile.</p>
              {payoutUpi && !upiOk && <p className="text-xs text-destructive">Enter a valid UPI ID, for example name@bank.</p>}</div>
            {nav(1, () => setStep(3), upiOk)}
          </>
        )}

        {step === 3 && (
          <>
            <h2 className="font-headline text-xl font-bold">Choose your plan</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {packages.map((pkg) => (
                <button key={pkg.id} type="button" onClick={() => { if (cartPlan?.id !== pkg.id) clearCart(); setSelected(pkg); setPickerOpen(true); }} className={`rounded-xl border-2 p-4 text-left transition ${selected?.id === pkg.id ? 'border-primary bg-primary/5' : 'border-muted hover:border-primary/30'}`}>
                  <p className="font-bold text-primary">{pkg.name}</p>
                  <p className="font-mono-data text-xl font-bold">{money(pkg.price)}</p>
                  <Badge variant="secondary">{pkg.bv} BV</Badge>
                </button>
              ))}
            </div>
            {selected && <Button type="button" variant="outline" className="w-full" onClick={() => setPickerOpen(true)}>{planReady ? `Products selected (${totalBv} BV), edit` : `Choose products for ${selected.name}`}</Button>}
            {selected && <PlanPickerDialog plan={selected} open={pickerOpen} onOpenChange={setPickerOpen} onConfirm={() => setPickerOpen(false)} busy={false} />}
            {nav(2, () => setStep(4), Boolean(planReady))}
          </>
        )}

        {step === 4 && selected && (
          <>
            <h2 className="font-headline text-xl font-bold">Pay and enter the payment details</h2>
            <p className="font-semibold">1. Scan and pay exactly {money(selected.price)}</p>
            <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
              {qrUrl ? <img src={qrUrl} alt="Company payment QR code" className="h-48 w-48 shrink-0 rounded-lg border bg-white object-contain p-1" /> : qrFailed ? <div className="grid h-48 w-48 shrink-0 place-items-center rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">QR image is temporarily unavailable. Pay with the UPI ID or bank details, or contact us.</div> : <div className="grid h-48 w-48 shrink-0 place-items-center rounded-lg border"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
              <div className="w-full min-w-0 text-sm">
                {pay_to?.upiId && <CopyRow label="UPI ID" value={pay_to.upiId} mono />}
                <p className="pt-1 text-muted-foreground">Keep the Transaction ID / UTR from your payment app.</p>
                {qrFailed && <div className="pt-2"><ContactUs /></div>}
              </div>
            </div>
            {pay_to && pay_to.bank.accountNumber && (
              <div className="rounded-lg border p-3 text-sm">
                <p className="font-semibold">Or pay by bank transfer</p>
                <div className="mt-2 divide-y">
                  <CopyRow label="Account name" value={pay_to.payeeName} />
                  <CopyRow label="Bank" value={pay_to.bank.bankName} />
                  <CopyRow label="Branch" value={pay_to.bank.branch} />
                  <CopyRow label="Account number" value={pay_to.bank.accountNumber} mono />
                  <CopyRow label="Account type" value={pay_to.bank.accountType} />
                  <CopyRow label="IFSC" value={pay_to.bank.ifsc} mono />
                  <CopyRow label="MICR" value={pay_to.bank.micr} mono />
                </div>
                <p className="mt-2 text-xs text-muted-foreground">Pay only into this company account.</p>
              </div>
            )}
            <p className="font-semibold">2. Enter your payment details</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="utr">Transaction ID / UTR</Label><Input id="utr" value={form.utr} onChange={(e) => setForm({ ...form, utr: e.target.value })} placeholder="e.g. 412345678901" className="font-mono uppercase" /></div>
              <div className="space-y-1.5"><Label htmlFor="amt" className="flex items-center gap-1.5">Amount paid (₹)<Lock className="h-3 w-3 text-muted-foreground" aria-hidden /></Label><Input id="amt" value={selected.price} disabled readOnly /><p className="text-[11px] text-muted-foreground">Set by your plan: {selected.name}.</p></div>
              <div className="space-y-1.5"><Label htmlFor="when">Date & time of payment</Label><Input id="when" type="datetime-local" max={localNow()} value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} /></div>
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="payer">Paid from (name or UPI ID)</Label><Input id="payer" value={form.payerName} onChange={(e) => setForm({ ...form, payerName: e.target.value })} /></div>
              <div className="sm:col-span-2"><ShotPicker file={shot} onFile={setShot} label="Payment screenshot (optional, helps us verify faster)" /></div>
            </div>
            <div className="flex gap-3 pt-2">
              <Button type="button" variant="outline" className="h-11 gap-2" onClick={() => setStep(3)} disabled={busy}><ArrowLeft className="h-4 w-4" />Back</Button>
              <Button className="h-11 flex-1" disabled={busy || !form.utr.trim() || !form.payerName.trim()} onClick={submitPayment}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Submit payment for verification'}</Button>
            </div>
          </>
        )}

        {step === 5 && (
          <>
            <h2 className="font-headline text-xl font-bold">KYC documents</h2>
            {docsDone ? (
              <>
                <p className="text-sm font-medium text-primary">All 3 documents are uploaded ✓</p>
                {nav(null, () => setStep(6), true)}
              </>
            ) : forMember ? (
              <>
                <p className="text-sm text-muted-foreground">ID proof, address proof and a live selfie of the member. The Super Admin will verify them.</p>
                <Button asChild variant="outline" className="w-full"><Link href={kycHref}>Upload documents</Link></Button>
              </>
            ) : <KycFlow embedded onSubmitted={() => setStep(6)} />}
          </>
        )}

        {step === 6 && (
          <>
            <h2 className="font-headline text-xl font-bold">Waiting for verification</h2>
            <ul className="space-y-2 text-sm">
              <li className="flex items-center gap-2">{verified ? <CheckCircle2 className="h-4 w-4 text-primary" /> : <Clock className="h-4 w-4 text-amber-600" />}{verified ? 'Payment verified' : 'Payment verification in progress'}</li>
              <li className="flex items-center gap-2">{docsDone ? <CheckCircle2 className="h-4 w-4 text-primary" /> : <Clock className="h-4 w-4 text-amber-600" />}{docsDone ? 'KYC documents received (the Super Admin reviews them)' : 'KYC documents still needed'}</li>
              <li className="flex items-center gap-2"><Clock className="h-4 w-4 text-muted-foreground" />Account activates automatically when both are done</li>
            </ul>
            {pay?.status === 'submitted' && (
              <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-100">
                <p className="flex items-center gap-2 font-semibold"><Clock className="h-4 w-4" />Payment submitted</p>
                <p className="text-sm">Transaction ID <b>{pay.utr}</b> · {money(pay.amountPaid)} · submitted {submittedAt}. Our team verifies payments within <b>12-24 hours</b>. This page updates automatically.</p>
                <div className="space-y-2 border-t border-amber-300/60 pt-3">
                  <ShotPicker file={shot} onFile={setShot} label={pay.hasProof ? 'Screenshot uploaded ✓ Replace it (optional)' : 'Add your payment screenshot (optional)'} />
                  {shot && <Button type="button" size="sm" disabled={busy} onClick={addShot}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Upload screenshot'}</Button>}
                </div>
                <div className="space-y-2"><p className="text-xs">Questions about your payment? Contact us.</p><ContactUs txn={pay.utr} /></div>
              </div>
            )}
            {!docsDone && <Button type="button" variant="outline" className="w-full" onClick={() => setStep(5)}>Go to KYC upload</Button>}
            <Button size="lg" className="h-12 w-full gap-2 font-semibold" disabled={!ready || busy} onClick={activate}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <><Rocket className="h-5 w-5" />Activate {forMember ? 'member' : 'my account'}</>}</Button>
            {!ready && <p className="text-center text-xs text-muted-foreground">Activation unlocks once the payment is verified and all 3 documents are in.</p>}
          </>
        )}
      </section>
    </div>
  );
}

export default function ActivatePage() { return <Suspense fallback={null}><ActivateContent /></Suspense>; }

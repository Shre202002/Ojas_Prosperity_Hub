'use client';

import { useState } from 'react';
import { Loader2, MessageCircle, PhoneCall } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SITE, whatsappLink } from '@/lib/site-config';
import { useCompanyPayment, useCompanyQr } from '@/lib/use-company-qr';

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
export function ContactUs({ txn, topic = 'my payment' }: { txn?: string; topic?: string }) {
  const wa = whatsappLink(`Hello, I need help with ${topic}${txn ? ` (Transaction ID ${txn})` : ''}.`);
  if (!wa && !SITE.phone) return null;
  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
      {wa && <Button asChild className="h-11 gap-2 bg-emerald-600 text-white hover:bg-emerald-700"><a href={wa} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-4 w-4" />Contact us</a></Button>}
      {SITE.phone && <Button asChild variant="outline" className="h-11 gap-2"><a href={`tel:${SITE.phone.replace(/\s/g, '')}`}><PhoneCall className="h-4 w-4" />Call {SITE.phone}</a></Button>}
    </div>
  );
}

/** The company QR, UPI ID and bank details a member pays to (all from the server's environment). */
export function PaymentInstructions() {
  const { url: qrUrl, failed: qrFailed } = useCompanyQr();
  const pay = useCompanyPayment();
  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
        {qrUrl ? <img src={qrUrl} alt="Company payment QR code" className="h-48 w-48 shrink-0 rounded-lg border bg-white object-contain p-1" />
          : qrFailed ? <div className="grid h-48 w-48 shrink-0 place-items-center rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">QR image is temporarily unavailable. Pay with the UPI ID or bank details, or contact us.</div>
          : <div className="grid h-48 w-48 shrink-0 place-items-center rounded-lg border"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
        <div className="w-full min-w-0 text-sm">
          {pay?.upiId && <CopyRow label="UPI ID" value={pay.upiId} mono />}
          <p className="pt-1 text-muted-foreground">Keep the Transaction ID / UTR from your payment app.</p>
          {qrFailed && <div className="pt-2"><ContactUs /></div>}
        </div>
      </div>
      {pay && pay.bank.accountNumber && (
        <div className="rounded-lg border p-3 text-sm">
          <p className="font-semibold">Or pay by bank transfer</p>
          <div className="mt-2 divide-y">
            <CopyRow label="Account name" value={pay.payeeName} />
            <CopyRow label="Bank" value={pay.bank.bankName} />
            <CopyRow label="Branch" value={pay.bank.branch} />
            <CopyRow label="Account number" value={pay.bank.accountNumber} mono />
            <CopyRow label="Account type" value={pay.bank.accountType} />
            <CopyRow label="IFSC" value={pay.bank.ifsc} mono />
            <CopyRow label="MICR" value={pay.bank.micr} mono />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Pay only into this company account.</p>
        </div>
      )}
    </div>
  );
}

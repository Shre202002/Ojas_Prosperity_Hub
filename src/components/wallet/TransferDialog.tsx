'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Landmark, Loader2, Smartphone } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/app-auth';
import { cn } from '@/lib/utils';

export type TransferLimits = { max: number; min: number; locked: boolean; hasOpenRequest: boolean; lockedUntil: string | null };
const inr = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const UPI = /^[\w.\-]{2,256}@[A-Za-z]{2,64}$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** "Transfer to bank account": request a manual payout from the rupee wallet to a bank account or UPI ID. */
export function TransferDialog({ open, onOpenChange, balance, limits, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; balance: number; limits: TransferLimits | null; onDone: () => void }) {
  const { toast } = useToast();
  const [method, setMethod] = useState<'bank' | 'upi'>('bank');
  const [amount, setAmount] = useState('');
  const [upi, setUpi] = useState('');
  const [holder, setHolder] = useState(''), [account, setAccount] = useState(''), [account2, setAccount2] = useState(''), [ifsc, setIfsc] = useState('');
  const [busy, setBusy] = useState(false), [sent, setSent] = useState(false);
  useEffect(() => { if (open) { setAmount(''); setUpi(''); setHolder(''); setAccount(''); setAccount2(''); setIfsc(''); setBusy(false); setSent(false); } }, [open]);

  const max = Math.min(balance, limits?.max ?? 2500);
  const n = Number(amount);
  const amountOk = Number.isFinite(n) && n >= (limits?.min ?? 100) && n <= max;
  const detailsOk = method === 'upi' ? UPI.test(upi.trim()) : holder.trim().length > 1 && /^\d{9,18}$/.test(account.replace(/\s/g, '')) && account === account2 && IFSC.test(ifsc.trim().toUpperCase());
  const locked = Boolean(limits?.locked);

  async function submit() {
    setBusy(true);
    try {
      await apiRequest('/api/wallet/withdraw', 'POST', { amount: n, method, accountDetails: method === 'upi' ? { upi: upi.trim() } : { holderName: holder.trim(), accountNumber: account.replace(/\s/g, ''), ifsc: ifsc.trim().toUpperCase() } });
      setSent(true); onDone();
    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not send request', description: e.message }); }
    finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Transfer to bank account</DialogTitle>
          <DialogDescription>Rupee wallet balance {inr(balance)}. Maximum {inr(limits?.max ?? 2500)} per transfer.</DialogDescription>
        </DialogHeader>

        {sent ? (
          <div className="space-y-3 py-4 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-primary" />
            <p className="text-lg font-semibold">Request sent</p>
            <p className="text-sm text-muted-foreground">{inr(n)} has been set aside from your rupee wallet. Our team transfers it manually and you will get a notification with the Transaction ID. After a completed transfer, the next one is available after 12 hours.</p>
            <Button className="w-full" onClick={() => onOpenChange(false)}>Done</Button>
          </div>
        ) : locked ? (
          <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
            {limits?.hasOpenRequest ? <p>You already have a transfer request waiting to be processed. You can request again once it is completed.</p> : <p>Transfers are locked for 12 hours after a completed transfer. Your next transfer is available after <b>{limits?.lockedUntil ? new Date(limits.lockedUntil).toLocaleString('en-IN') : ''}</b>.</p>}
            <Button variant="outline" className="w-full" onClick={() => onOpenChange(false)}>Close</Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Transfer to">
              {([['bank', 'Bank account', Landmark], ['upi', 'UPI ID', Smartphone]] as const).map(([key, label, Icon]) => (
                <button key={key} type="button" role="radio" aria-checked={method === key} onClick={() => setMethod(key)} className={cn('flex items-center justify-center gap-2 rounded-xl border-2 px-3 py-3 text-sm font-semibold transition', method === key ? 'border-primary bg-primary/5 text-primary' : 'border-muted')}><Icon className="h-4 w-4" />{label}</button>
              ))}
            </div>

            {method === 'upi' ? (
              <div className="space-y-1.5"><Label htmlFor="tf-upi">UPI ID</Label><Input id="tf-upi" value={upi} onChange={(e) => setUpi(e.target.value)} placeholder="name@bank" autoComplete="off" />{upi && !UPI.test(upi.trim()) && <p className="text-xs text-destructive">Enter a valid UPI ID.</p>}</div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5"><Label htmlFor="tf-name">Account holder name</Label><Input id="tf-name" value={holder} onChange={(e) => setHolder(e.target.value)} /></div>
                <div className="space-y-1.5"><Label htmlFor="tf-acc">Account number</Label><Input id="tf-acc" inputMode="numeric" value={account} onChange={(e) => setAccount(e.target.value.replace(/[^\d\s]/g, ''))} autoComplete="off" /></div>
                <div className="space-y-1.5"><Label htmlFor="tf-acc2">Confirm account number</Label><Input id="tf-acc2" inputMode="numeric" value={account2} onChange={(e) => setAccount2(e.target.value.replace(/[^\d\s]/g, ''))} autoComplete="off" />{account2 && account !== account2 && <p className="text-xs text-destructive">Account numbers do not match.</p>}</div>
                <div className="space-y-1.5"><Label htmlFor="tf-ifsc">IFSC code</Label><Input id="tf-ifsc" value={ifsc} onChange={(e) => setIfsc(e.target.value.toUpperCase())} placeholder="SBIN0001234" className="font-mono" maxLength={11} />{ifsc && !IFSC.test(ifsc.trim()) && <p className="text-xs text-destructive">Enter a valid IFSC code.</p>}</div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="tf-amt">Amount (₹)</Label>
              <div className="flex gap-2"><Input id="tf-amt" type="number" inputMode="decimal" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={`Up to ${inr(max)}`} /><Button type="button" variant="outline" onClick={() => setAmount(String(max))} disabled={max <= 0}>Max</Button></div>
              {amount && !amountOk && <p className="text-xs text-destructive">Enter an amount between {inr(limits?.min ?? 100)} and {inr(max)}.</p>}
            </div>

            <Button className="w-full" disabled={!amountOk || !detailsOk || busy} onClick={submit}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Send transfer request'}</Button>
            <p className="text-center text-xs text-muted-foreground">Transfers are processed manually. Deductions were already applied when you converted your BV.</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

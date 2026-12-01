'use client';

import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/app-auth';
import { feeBreakdown } from '@/lib/wallet-fees';

const inr = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "Get money to rupee wallet": converts BV to INR and shows the full 15% deduction breakdown before confirming. */
export function ConvertDialog({ open, onOpenChange, bvBalance, rate, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; bvBalance: number; rate: number; onDone: () => void }) {
  const { toast } = useToast();
  const [bv, setBv] = useState('');
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState('');
  useEffect(() => { if (open) { setBv(''); setBusy(false); setRequestId(crypto.randomUUID()); } }, [open]);

  const amount = Number(bv);
  const valid = Number.isFinite(amount) && amount > 0 && amount <= bvBalance;
  const fees = useMemo(() => feeBreakdown((valid ? amount : 0) * rate), [valid, amount, rate]);

  async function confirm() {
    setBusy(true);
    try {
      const r = await apiRequest('/api/wallet/convert', 'POST', { bvAmount: amount, requestId });
      toast({ title: 'Money added to your rupee wallet', description: `${inr(r.rupeeAmount)} added after deductions.` });
      onOpenChange(false); onDone();
    } catch (e: any) { toast({ variant: 'destructive', title: 'Could not convert', description: e.message }); setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Get money to rupee wallet</DialogTitle>
          <DialogDescription>Convert your earned commission BV into rupees. 1 BV = ₹{rate.toFixed(2)}.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="cv-bv">BV to convert (you have {bvBalance.toLocaleString('en-IN')} BV)</Label>
            <div className="flex gap-2">
              <Input id="cv-bv" type="number" inputMode="decimal" min="0" max={bvBalance} value={bv} onChange={(e) => setBv(e.target.value)} placeholder="e.g. 1500" />
              <Button type="button" variant="outline" onClick={() => setBv(String(bvBalance))} disabled={bvBalance <= 0}>Max</Button>
            </div>
            {bv && !valid && <p className="text-xs text-destructive">Enter an amount between 0 and {bvBalance.toLocaleString('en-IN')} BV.</p>}
          </div>

          <div className="space-y-2 rounded-xl border bg-muted/40 p-4 text-sm">
            <div className="flex items-center justify-between gap-2 font-semibold"><span>{valid ? amount.toLocaleString('en-IN') : 0} BV</span><ArrowRight className="h-4 w-4 text-muted-foreground" /><span>{inr(fees.gross)}</span></div>
            <div className="divide-y rounded-lg border bg-background">
              {fees.lines.map((line) => (
                <div key={line.key} className="flex items-start justify-between gap-3 px-3 py-2">
                  <span className="min-w-0 text-muted-foreground">{line.label} <span className="whitespace-nowrap">({Math.round(line.rate * 100)}%)</span></span>
                  <span className="whitespace-nowrap font-medium text-red-600">− {inr(line.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between px-3 py-2 font-medium"><span>Total deductions (15%)</span><span className="text-red-600">− {inr(fees.totalFee)}</span></div>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-primary/10 px-3 py-3 text-base font-bold text-primary"><span>Added to your rupee wallet</span><span>{inr(fees.net)}</span></div>
          </div>

          <Button className="w-full" disabled={!valid || busy} onClick={confirm}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Confirm and add to rupee wallet'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

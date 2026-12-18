'use client';

import { ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { openProof } from '@/lib/proof-view';

const inr = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Processing', cls: 'bg-amber-500' }, approved: { label: 'Approved', cls: 'bg-amber-500' }, processing: { label: 'Processing', cls: 'bg-amber-500' },
  paid: { label: 'Transferred', cls: 'bg-emerald-600' }, rejected: { label: 'Rejected', cls: 'bg-red-600' }, failed: { label: 'Failed', cls: 'bg-red-600' },
};
const mask = (v?: string) => (v ? `••••${v.slice(-4)}` : '');

export function TransferHistory({ transfers }: { transfers: any[] }) {
  return (
    <Card className="overflow-hidden rounded-xl border-none shadow-xl">
      <CardHeader className="border-b bg-white p-4 sm:p-6"><CardTitle className="text-lg sm:text-xl">My payouts</CardTitle></CardHeader>
      <CardContent className="divide-y p-0">
        {transfers.length === 0 && <p className="px-5 py-10 text-center text-sm text-muted-foreground">No payouts yet. They are created automatically at 12 noon and 12 midnight.</p>}
        {transfers.map((t) => {
          const s = STATUS[t.status] || { label: t.status, cls: 'bg-muted' };
          const to = t.method === 'bank' ? `${t.accountDetails?.holderName || 'Bank account'} · ${mask(t.accountDetails?.accountNumber)} · ${t.accountDetails?.ifsc || ''}` : t.accountDetails?.upi;
          return (
            <div key={t.id} className="flex flex-col gap-1 px-4 py-3 text-sm sm:px-6">
              <div className="flex items-center justify-between gap-2"><b className="text-base">{inr(t.amount)}</b><Badge className={`${s.cls} border-none`}>{s.label}</Badge></div>
              <p className="break-all text-muted-foreground">To {t.method === 'bank' ? 'bank' : 'UPI'}: {to}</p>
              {t.auto && t.earnedBv != null && <p className="text-xs text-muted-foreground">Earned {Number(t.earnedBv).toLocaleString('en-IN')} BV · after plan capping {Number(t.earnedBv - (t.forfeitBv || 0)).toLocaleString('en-IN')} BV = {inr(t.grossInr)} · deductions {inr(t.feesInr)}{t.forfeitInr > 0 ? ` · ${inr(t.forfeitInr)} above your capping went to the company fund` : ''}</p>}
              <p className="text-xs text-muted-foreground">Requested {new Date(t.createdAt).toLocaleString('en-IN')}{t.paidAt ? ` · Paid ${new Date(t.paidAt).toLocaleString('en-IN')}` : ''}</p>
              {t.transactionId && <p className="text-xs">Transaction ID: <b className="font-mono">{t.transactionId}</b>{t.hasProof && <button type="button" onClick={() => openProof(t.id)} className="ml-2 inline-flex items-center gap-1 font-semibold text-primary underline underline-offset-2"><ExternalLink className="h-3 w-3" />View proof</button>}</p>}
              {t.rejectionReason && <p className="text-xs text-red-600">Reason: {t.rejectionReason}. The amount was returned to your rupee wallet.</p>}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

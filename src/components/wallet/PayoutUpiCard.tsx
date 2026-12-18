'use client';

import { useEffect, useState } from 'react';
import { Loader2, Save, Smartphone } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/app-auth';

const UPI = /^[\w.\-]{2,256}@[A-Za-z]{2,64}$/;

/** The UPI ID automatic payouts are sent to; the member can change it any time. */
export function PayoutUpiCard() {
  const { toast } = useToast();
  const [upi, setUpi] = useState(''), [saved, setSaved] = useState(''), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  useEffect(() => { apiRequest('/api/wallet').then((r) => { const v = r.data?.payout?.upi || ''; setUpi(v); setSaved(v); }).catch(() => undefined).finally(() => setLoading(false)); }, []);
  const save = async () => {
    setBusy(true);
    try { await apiRequest('/api/profile', 'PATCH', { payoutUpi: upi.trim() }); setSaved(upi.trim().toLowerCase()); toast({ title: 'Payout UPI saved', description: 'Your next automatic payout goes to this UPI ID.' }); }
    catch (e: any) { toast({ variant: 'destructive', title: 'Could not save', description: e.message }); }
    finally { setBusy(false); }
  };
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-lg text-primary"><Smartphone className="h-5 w-5" />Payout UPI ID</CardTitle><CardDescription>Your earnings are sent here automatically at 12 noon and 12 midnight.</CardDescription></CardHeader>
      <CardContent className="space-y-2">
        {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input value={upi} autoCapitalize="none" onChange={(e) => setUpi(e.target.value)} placeholder="yourname@bank" />
            <Button onClick={save} disabled={busy || !UPI.test(upi.trim()) || upi.trim().toLowerCase() === saved}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Save</Button>
          </div>
        )}
        {!loading && !saved && <p className="text-xs font-semibold text-amber-700">No payout UPI yet: you will not be paid until you add one.</p>}
      </CardContent>
    </Card>
  );
}

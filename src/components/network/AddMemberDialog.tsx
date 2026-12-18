'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/app-auth';
import { isValidUsername, normalizeUsername, USERNAME_HINT } from '@/lib/username';

export type OpenSlot = { parentUid: string; parentName: string; side: 'left' | 'right'; adminUid: string };

/** Creates a member straight into an open slot (sponsor = the adder). The member starts unactivated; the adder then submits the QR payment and documents for them. */
export function AddMemberDialog({ slot, onClose }: { slot: OpenSlot | null; onClose: () => void }) {
  const router = useRouter();
  const { toast } = useToast();
  const [name, setName] = useState(''), [username, setUsername] = useState(''), [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false), [busy, setBusy] = useState(false);

  useEffect(() => { if (slot) { setName(''); setUsername(''); setPassword(''); setBusy(false); } }, [slot]);
  if (!slot) return null;
  const ok = name.trim().length > 1 && isValidUsername(normalizeUsername(username)) && password.length >= 6;

  async function create() {
    setBusy(true);
    try {
      const body = { registrationType: 'admin_added', parentId: slot!.parentUid, side: slot!.side, name: name.trim(), username: normalizeUsername(username), password };
      await apiRequest('/api/network/provision', 'POST', { ...body, precheck: true });
      const result = await apiRequest('/api/network/provision', 'POST', body);
      toast({ title: 'Member added', description: `${name.trim()} can sign in with their username and password. Finish their payment and documents to activate them.` });
      onClose();
      router.push(`/dashboard/activate?member=${result.uid}`);
    } catch (e: any) { toast({ variant: 'destructive', title: 'Cannot add member', description: e.message }); setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add member – {slot.side} slot under {slot.parentName}</DialogTitle>
          <DialogDescription>You are the sponsor. The member is shown as not activated until their plan payment is verified and their documents are uploaded.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5"><Label htmlFor="am-name">Full name</Label><Input id="am-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="am-username">Username</Label><Input id="am-username" autoCapitalize="none" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} /><p className="text-xs text-muted-foreground">{USERNAME_HINT}</p></div>
          <div className="space-y-1.5"><Label htmlFor="am-pass">Password (min 6)</Label>
            <div className="relative"><Input id="am-pass" type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} className="pr-11" />
              <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground">{showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div></div>
          <Button className="w-full" disabled={!ok || busy} onClick={create}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Add member'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

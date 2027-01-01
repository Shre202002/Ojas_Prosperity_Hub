'use client';

import { useState } from 'react';
import { ImagePlus, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { shrinkImage } from '@/lib/upload-utils';

/** File picker for the optional payment screenshot (photos are shrunk first so the upload stays small). */
export function ShotPicker({ file, onFile, label }: { file: File | null; onFile: (f: File | null) => void; label: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="shot">{label}</Label>
      <Input id="shot" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={async (e) => { const picked = e.target.files?.[0]; onFile(picked ? await shrinkImage(picked) : null); }} />
      {file && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><ImagePlus className="h-3.5 w-3.5" />{file.name}</p>}
    </div>
  );
}

/** Sends a screenshot for an already submitted payment (activation, repurchase or upgrade). Returns an error message, or null on success. */
export async function uploadPaymentShot(orderId: string, file: File): Promise<string | null> {
  try {
    const body = new FormData(); body.append('orderId', orderId); body.append('file', file);
    const res = await fetch('/api/payments/proof', { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('sjapl_session_token') || ''}` }, body });
    const out = await res.json().catch(() => ({}));
    return res.ok ? null : out.error || 'Upload failed.';
  } catch (e: any) { return e?.message || 'Upload failed.'; }
}

/** "Add or replace your screenshot" block for a payment that is waiting for verification. */
export function ShotAdder({ orderId, hasProof, onUploaded }: { orderId: string; hasProof?: boolean; onUploaded: () => void }) {
  const { toast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  async function send() {
    if (!file) return;
    setBusy(true);
    const error = await uploadPaymentShot(orderId, file);
    setBusy(false);
    if (error) { toast({ variant: 'destructive', title: 'Screenshot not uploaded', description: error }); return; }
    setFile(null); toast({ title: 'Screenshot uploaded' }); onUploaded();
  }
  return (
    <div className="space-y-2 border-t border-amber-300/60 pt-3">
      <ShotPicker file={file} onFile={setFile} label={hasProof ? 'Screenshot uploaded ✓ Replace it (optional)' : 'Add your payment screenshot (optional)'} />
      {file && <Button type="button" size="sm" disabled={busy} onClick={send}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Upload screenshot'}</Button>}
    </div>
  );
}

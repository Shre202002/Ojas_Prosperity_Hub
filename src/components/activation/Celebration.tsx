'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { PartyPopper } from 'lucide-react';
import { Button } from '@/components/ui/button';

const COLORS = ['#f59e0b', '#10b981', '#3b82f6', '#ec4899', '#8b5cf6', '#ef4444'];

/** "All done" screen with falling confetti (pure CSS, switched off for people who prefer reduced motion). */
export function Celebration({ name, planName, kycStatus, forMember }: { name?: string; planName?: string; kycStatus?: string; forMember?: boolean }) {
  const pieces = useMemo(() => Array.from({ length: 48 }, (_, i) => ({ left: Math.random() * 100, delay: Math.random() * 1.8, dur: 2.8 + Math.random() * 2.2, size: 6 + Math.random() * 6, color: COLORS[i % COLORS.length], spin: Math.random() * 360 })), []);
  const kycLine = kycStatus === 'verified' ? 'Your KYC is verified.' : kycStatus === 'rejected' ? 'Your KYC needs correction. Please upload it again from the KYC page.' : 'Your KYC is waiting for Super Admin approval. Adding members and withdrawals unlock once it is verified.';
  return (
    <div className="relative mx-auto max-w-xl overflow-hidden rounded-2xl border bg-card p-8 text-center shadow-sm sm:p-12" role="status">
      <style>{`@keyframes sj-fall{0%{transform:translateY(-20px) rotate(0);opacity:1}100%{transform:translateY(520px) rotate(720deg);opacity:0}}@media (prefers-reduced-motion:reduce){.sj-confetti{display:none}}`}</style>
      <div className="sj-confetti pointer-events-none absolute inset-0" aria-hidden>
        {pieces.map((p, i) => <span key={i} className="absolute top-0 block rounded-sm" style={{ left: `${p.left}%`, width: p.size, height: p.size * 0.6, background: p.color, transform: `rotate(${p.spin}deg)`, animation: `sj-fall ${p.dur}s ${p.delay}s ease-in forwards` }} />)}
      </div>
      <div className="relative space-y-4">
        <PartyPopper className="mx-auto h-16 w-16 text-primary" aria-hidden />
        <h1 className="font-headline text-3xl font-bold sm:text-4xl">{forMember ? 'Member activated!' : "You're all set!"}</h1>
        <p className="text-muted-foreground">{forMember ? `${name || 'The member'}'s account is now active` : 'Your account is now active'}{planName ? <> on the <b className="text-foreground">{planName}</b> plan</> : null}. Your referral links are unlocked.</p>
        <p className="rounded-xl bg-primary/5 p-3 text-sm">{kycLine}</p>
        <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:justify-center">
          <Button asChild size="lg"><Link href={forMember ? '/dashboard/network' : '/dashboard'}>{forMember ? 'Back to my network' : 'Go to my dashboard'}</Link></Button>
          {!forMember && <Button asChild size="lg" variant="outline"><Link href="/dashboard/network">Open my network</Link></Button>}
        </div>
      </div>
    </div>
  );
}

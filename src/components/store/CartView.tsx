'use client';

import Link from 'next/link';
import Image from '@/components/SiteImage';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiRequest, useUser } from '@/lib/app-auth';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { BV_TOLERANCE, isPlanFilled, planMatch } from '@/lib/bv-plan';
import { usePlans } from '@/lib/use-plans';
import { useCart } from '@/lib/cart';
import { formatPrice } from '@/lib/money';

export function CartView() {
  const router = useRouter();
  const { items, hydrated, subtotal, totalBv, setQty, remove, setPlan } = useCart();
  const { plans } = usePlans();
  // Activated members check out as a REPURCHASE (QR payment, commission to their sponsor line) instead of buying a first plan.
  const { user } = useUser();
  const [member, setMember] = useState(false);
  useEffect(() => { if (!user) { setMember(false); return; } apiRequest('/api/network/status').then((r) => setMember(Boolean(r.activated))).catch(() => undefined); }, [user?.uid]);
  const matched = planMatch(totalBv, plans);

  if (!hydrated) return <div className="py-24 text-center text-muted-foreground" aria-live="polite">Loading your cart…</div>;

  if (items.length === 0) {
    return (
      <div className="py-24 text-center">
        <p className="font-headline text-4xl font-semibold text-primary">Your cart is empty.</p>
        <p className="mt-2 text-muted-foreground">Add a product and it will appear here.</p>
        <Button asChild className="mt-6 h-12 px-8"><Link href="/shop">Browse products</Link></Button>
      </div>
    );
  }

  return (
    <div className="grid gap-8 pb-28 pt-6 sm:py-10 lg:grid-cols-[1.2fr_1fr] lg:gap-16 lg:pb-10">
      <section aria-labelledby="items-heading">
        <h2 id="items-heading" className="font-headline text-2xl font-semibold text-primary sm:text-3xl">Your items</h2>
        <ul className="mt-4 divide-y border-y">
          {items.map((item) => (
            <li key={item.id} className="flex gap-3 py-4 sm:gap-4 sm:py-5">
              <div className="relative h-24 w-[72px] shrink-0 overflow-hidden rounded-t-full bg-secondary sm:h-28 sm:w-[88px]">
                {item.image && <Image src={item.image} alt="" fill sizes="88px" className="object-cover" />}
              </div>
              <div className="min-w-0 flex-1">
                <Link href={`/products/${item.slug}`} className="font-headline text-lg font-semibold text-primary hover:underline sm:text-2xl">{item.name}</Link>
                <p className="text-sm text-muted-foreground">{formatPrice(item.price)} each</p>
                <div className="mt-3 flex flex-wrap items-center gap-1">
                  <Button type="button" variant="outline" size="icon" className="h-9 w-9" onClick={() => setQty(item.id, item.qty - 1)} disabled={item.qty <= 1} aria-label={`Decrease ${item.name}`}><Minus className="w-3 h-3" /></Button>
                  <span className="w-10 text-center tabular-nums">{item.qty}</span>
                  <Button type="button" variant="outline" size="icon" className="h-9 w-9" onClick={() => setQty(item.id, item.qty + 1)} disabled={!!item.maxQty && item.qty >= item.maxQty} aria-label={`Increase ${item.name}`}><Plus className="w-3 h-3" /></Button>
                  <Button type="button" variant="ghost" className="ml-1 h-9 gap-1 px-2 text-muted-foreground sm:ml-3" onClick={() => remove(item.id)} aria-label={`Remove ${item.name}`}><Trash2 className="w-4 h-4" /><span className="hidden sm:inline">Remove</span></Button>
                </div>
              </div>
              <p className="shrink-0 whitespace-nowrap font-semibold tabular-nums">{formatPrice(item.price * item.qty)}</p>
            </li>
          ))}
        </ul>
        <p className="mt-5 flex justify-between text-xl font-semibold"><span>Subtotal</span><span className="tabular-nums">{formatPrice(subtotal)}</span></p>
        <p className="mt-1 text-sm text-muted-foreground">Your plan price is fixed and covers the products in your cart.</p>
      </section>

      {member && (
        <section aria-labelledby="plan-heading" className="scroll-mt-4 lg:border-l lg:pl-12">
          <h2 id="plan-heading" className="font-headline text-2xl font-semibold text-primary sm:text-3xl">Repurchase</h2>
          <p className="mt-1 text-muted-foreground">Buy these products again. Your sponsor line earns repurchase commission on the BV.</p>
          <p className="mt-4 flex justify-between text-lg font-semibold"><span>Cart BV</span><span className="tabular-nums">{totalBv}</span></p>
          <p className="mt-1 flex justify-between text-lg font-semibold"><span>Total to pay</span><span className="tabular-nums">{formatPrice(subtotal)}</span></p>
          <Button onClick={() => router.push('/dashboard/repurchase')} disabled={totalBv <= 0} className="mt-5 h-12 w-full text-base font-semibold">Repurchase · pay {formatPrice(subtotal)}</Button>
          <p className="mt-3 text-xs text-muted-foreground">You pay the product prices by QR and the Super Admin verifies it within 12-24 hours.</p>
        </section>
      )}
      {!member && <section aria-labelledby="plan-heading" className="scroll-mt-4 lg:border-l lg:pl-12">
        <h2 id="plan-heading" className="font-headline text-2xl font-semibold text-primary sm:text-3xl">Checkout</h2>
        <p className="mt-1 text-muted-foreground">Fill one BV plan with your products to check out.</p>
        <p className="mt-4 flex justify-between text-lg font-semibold"><span>Cart BV</span><span className="tabular-nums">{totalBv}</span></p>
        <ul className="mt-3 space-y-2">
          {plans.map((p) => {
            const match = isPlanFilled(p, totalBv);
            return (
              <li key={p.id} className={`rounded-md border p-3 text-sm ${match ? 'border-primary bg-primary/5' : ''}`}>
                <div className="flex flex-wrap justify-between gap-x-2 font-medium"><span className="min-w-0">{p.name} · {p.bv} BV</span><span className="whitespace-nowrap">{formatPrice(p.price)}</span></div>
                <Progress value={Math.min(100, (totalBv / p.bv) * 100)} className="mt-2 h-2" />
                <p className="mt-1 text-xs text-muted-foreground">{match ? 'Plan filled' : totalBv > p.bv ? `${totalBv - p.bv} BV over, remove items` : `Add ${p.bv - BV_TOLERANCE - totalBv > 0 ? `${p.bv - BV_TOLERANCE - totalBv}–${p.bv - totalBv}` : p.bv - totalBv} more BV`}</p>
              </li>
            );
          })}
        </ul>
        <Button disabled={!matched} onClick={() => { if (matched) { setPlan({ id: matched.id, bv: matched.bv }); router.push('/register'); } }} className="mt-5 h-12 w-full text-base font-semibold">
          {matched ? `Checkout · ${formatPrice(matched.price)}` : 'Fill a plan to check out'}
        </Button>
        <p className="mt-3 text-xs text-muted-foreground">You pay the fixed plan price. By continuing you agree to our <Link href="/terms" className="underline underline-offset-4">terms</Link> and <Link href="/privacy" className="underline underline-offset-4">privacy policy</Link>.</p>
      </section>}

      {/* Phones: keep the total and the next step in reach without scrolling past the items. */}
      <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t bg-background/95 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
        <div className="min-w-0 flex-1 leading-tight"><p className="text-xs text-muted-foreground">{matched ? matched.name : `Cart BV ${totalBv}`}</p><p className="truncate font-semibold tabular-nums">{matched ? formatPrice(matched.price) : formatPrice(subtotal)}</p></div>
        <Button className="h-11 shrink-0 px-5 font-semibold" onClick={() => { if (member) router.push('/dashboard/repurchase'); else if (matched) { setPlan({ id: matched.id, bv: matched.bv }); router.push('/register'); } else document.getElementById('plan-heading')?.scrollIntoView({ behavior: 'smooth' }); }}>{member ? 'Repurchase' : matched ? 'Checkout' : 'Choose a plan'}</Button>
      </div>
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { useAuth, useUser, useFirestore, useDoc, useMemoFirebase, doc, signOut, apiRequest } from '@/lib/app-auth';
import { isActivated } from '@/lib/activation';
import { pairsOf, rankOf, rankThemeVars } from '@/lib/ranks';
import { NotificationBell } from '@/components/layout/NotificationBell';
import { useActivationWatcher } from '@/lib/use-activation-watcher';
import {
  LayoutDashboard, Network, User, ShieldCheck, LogOut, Package, ClipboardCheck, Sparkles, History, Globe, ShoppingBag,
  Fingerprint, WalletCards, Trophy, Repeat, Menu, Loader2, GalleryHorizontal, Moon, Sun, ChevronDown, type LucideIcon,
} from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { BrandLogo } from '@/components/layout/BrandLogo';
import '@/components/vertix/vertix.css';

type NavItem = { name: string; short: string; href: string; icon: LucideIcon; badge?: number };

const memberNav: NavItem[] = [
  { name: 'Dashboard', short: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
  { name: 'My Network', short: 'Network', href: '/dashboard/network', icon: Network },
  { name: 'Wallets', short: 'Wallets', href: '/dashboard/wallet', icon: WalletCards },
  { name: 'KYC Verification', short: 'KYC', href: '/dashboard/kyc', icon: ShieldCheck },
  { name: 'Network Reviews', short: 'Reviews', href: '/dashboard/network/reviews', icon: ClipboardCheck },
  { name: 'Repurchase', short: 'Repurchase', href: '/dashboard/repurchase', icon: Repeat },
  { name: 'Upgrade Plan', short: 'Upgrade', href: '/dashboard/upgrade', icon: Repeat },
  { name: 'My Rank', short: 'Rank', href: '/dashboard/ranks', icon: Trophy },
  { name: 'AI Assistant', short: 'Assistant', href: '/dashboard/ai-assistant', icon: Sparkles },
  { name: 'Profile', short: 'Profile', href: '/dashboard/profile', icon: User },
];

// Admins get the shared pages that apply to them plus the management group.
const adminShared = memberNav.filter((item) => !['/dashboard/kyc', '/dashboard/wallet', '/dashboard/ranks', '/dashboard/repurchase', '/dashboard/upgrade'].includes(item.href));
const adminNav: NavItem[] = [
  { name: 'Wallets & Income', short: 'Wallets', href: '/dashboard/admin/wallet', icon: WalletCards },
  { name: 'KYC Review Hub', short: 'KYC Hub', href: '/dashboard/admin/kyc', icon: Fingerprint },
  { name: 'Payment Verification', short: 'Payments', href: '/dashboard/admin/payments', icon: ClipboardCheck },
  { name: 'Product Catalog', short: 'Products', href: '/dashboard/admin/products', icon: ShoppingBag },
  { name: 'Hero Banners', short: 'Banners', href: '/dashboard/admin/hero', icon: GalleryHorizontal },
  { name: 'Ledger Audit', short: 'Audit', href: '/dashboard/admin/transactions', icon: History },
  { name: 'Transaction Ledger', short: 'Ledger', href: '/dashboard/admin/ledger', icon: History },
  { name: 'Global Trees & Add Member', short: 'Trees', href: '/dashboard/admin/trees', icon: Globe },
  { name: 'Packages & Rates', short: 'Packages', href: '/dashboard/admin/packages', icon: Package },
  { name: 'Transfer Requests', short: 'Transfers', href: '/dashboard/admin/withdrawals', icon: WalletCards },
  { name: 'Users', short: 'Users', href: '/dashboard/admin/users', icon: User },
];

/** The nav item whose href is the longest prefix of the current path (so /network/reviews does not also light up /network). */
function activeHref(pathname: string, items: NavItem[]) {
  return items
    .filter((i) => pathname === i.href || (i.href !== '/dashboard' && pathname.startsWith(i.href + '/')))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

function SheetNav({ items, active, label, onNavigate }: { items: NavItem[]; active?: string; label?: string; onNavigate: () => void }) {
  return (
    <div className="space-y-1">
      {label && <p className="px-3 pb-1 pt-4 text-[10px] font-semibold uppercase tracking-[0.18em] text-sidebar-primary">{label}</p>}
      {items.map((item) => (
        <Link key={item.href} href={item.href} onClick={onNavigate} aria-current={active === item.href ? 'page' : undefined}
          className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${active === item.href ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-primary/40' : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/60'}`}>
          <item.icon className="h-4 w-4 shrink-0" /><span className="truncate">{item.name}</span>{!!item.badge && <span className="ml-auto grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-none text-white shadow-[0_0_0_3px_rgba(220,38,38,0.25)]" aria-label={`${item.badge} waiting`}>{item.badge}</span>}
        </Link>
      ))}
    </div>
  );
}

function SideLink({ item, on }: { item: NavItem; on: boolean }) {
  return (
    <Link href={item.href} aria-current={on ? 'page' : undefined} className="relative flex items-center gap-3 rounded-full px-3 py-2.5 text-[13px] font-medium">
      {on && <motion.span data-vx-motion layoutId="vx-side" className="absolute inset-0 rounded-full" style={{ background: 'var(--vx-on)' }} transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}
      <item.icon className="relative h-4 w-4 shrink-0" style={{ color: on ? 'var(--vx-on-fg)' : 'var(--vx-ink)' }} />
      <span className="relative truncate" style={{ color: on ? 'var(--vx-on-fg)' : 'var(--vx-ink)', opacity: on ? 1 : 0.8 }}>{item.name}</span>
      {!!item.badge && <span className="relative ml-auto grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-none text-white shadow-[0_0_0_3px_rgba(220,38,38,0.25)]" aria-label={`${item.badge} waiting`}>{item.badge}</span>}
    </Link>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const auth = useAuth();
  const db = useFirestore();
  const { user, loading } = useUser(auth);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dark, setDark] = useState(false);

  useEffect(() => { try { setDark(localStorage.getItem('sjapl_dash_theme') === 'dark'); } catch { /* storage unavailable */ } }, []);
  // Portals (menus, dialogs, sheets) render outside .vx, so the dark class lives on <html> while the dashboard is open.
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    return () => document.documentElement.classList.remove('dark');
  }, [dark]);
  const setTheme = (d: boolean) => { setDark(d); try { localStorage.setItem('sjapl_dash_theme', d ? 'dark' : 'light'); } catch { /* ignore */ } };

  const distributorRef = useMemoFirebase(() => (user && db ? doc(db, 'distributors', user.uid) : null), [db, user?.uid]);
  const [activationTick, setActivationTick] = useState(0);
  const { data: distributor } = useDoc(distributorRef, activationTick);

  useEffect(() => { if (!loading && !user) router.push('/login'); }, [user, loading, router]);
  // Achievement theme: members who reached a rank (pairs, see lib/ranks.ts) get that rank's colours; admins and unranked members keep the default green.
  const rank = distributor && distributor.rank !== 'Admin' && user?.role !== 'admin' ? rankOf(pairsOf(distributor.leftBV, distributor.rightBV)) : null;
  // A member waiting for verification: when the server activates the account, refresh the profile so the "not activated" banner disappears by itself.
  useActivationWatcher(Boolean(distributor && distributor.rank !== 'Admin' && !isActivated(distributor)), () => setActivationTick((t) => t + 1));
  // Pending QR payments waiting for the Super Admin, shown as a count on the nav item.
  const [pendingPayments, setPendingPayments] = useState(0);
  const [pendingTransfers, setPendingTransfers] = useState(0);
  const [pendingKyc, setPendingKyc] = useState(0);
  const adminUser = Boolean(user && (user.role === 'admin' || distributor?.rank === 'Admin'));
  useEffect(() => {
    if (!adminUser) return;
    const load = () => { apiRequest('/api/admin/payments').then((r) => setPendingPayments(Number(r.pending || 0))).catch(() => undefined); apiRequest('/api/admin/withdrawals').then((r) => setPendingTransfers(Number(r.pending || 0))).catch(() => undefined); apiRequest('/api/admin/kyc?summary=1').then((r) => setPendingKyc(Number(r.pending || 0))).catch(() => undefined); };
    load(); const t = setInterval(load, 60_000); return () => clearInterval(t);
  }, [adminUser]);

  if (loading) return (
    <div className="flex min-h-dvh w-full items-center justify-center bg-background"><Loader2 className="h-10 w-10 animate-spin text-primary" /></div>
  );
  if (!user) return null;

  const isAdmin = user.role === 'admin' || distributor?.rank === 'Admin';
  const displayName = user.displayName || distributor?.name || user.username || user.email;
  const initials = String(displayName || '?').trim().slice(0, 2).toUpperCase();
  const handleSignOut = () => { signOut(auth).then(() => router.push('/login')); };
  const primary = isAdmin ? adminShared : memberNav;
  // Red count pills on the admin items that have something waiting for a decision.
  const waiting: Record<string, number> = { '/dashboard/admin/payments': pendingPayments, '/dashboard/admin/withdrawals': pendingTransfers, '/dashboard/admin/kyc': pendingKyc };
  const adminItems = adminNav.map((i) => (waiting[i.href] ? { ...i, badge: waiting[i.href] } : i));
  const active = activeHref(pathname, [...primary, ...(isAdmin ? adminNav : [])]);
  const adminActive = isAdmin && adminNav.some((i) => i.href === active);
  const isHome = pathname === '/dashboard';

  return (
    <div className="vx" data-theme={dark ? 'dark' : 'light'} data-rank={rank?.slug} style={rank ? (rankThemeVars(rank, dark) as React.CSSProperties) : undefined}>
      <div className="mx-auto max-w-[1560px] p-1.5 sm:p-4">
        <div className="rounded-[24px] p-2.5 sm:rounded-[32px] sm:p-5" style={{ background: 'var(--vx-shell)' }}>
          <motion.header data-vx-motion initial={{ opacity: 0, y: -16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="flex items-center gap-2 sm:gap-3">
            <div className="vx-pill flex items-center p-1.5"><BrandLogo href="/dashboard" size={36} showName={false} /></div>

            <nav aria-label="Dashboard" className={`vx-pill vx-scroll hidden min-w-0 max-w-full gap-1 overflow-x-auto p-1.5 md:mx-auto ${isAdmin ? '' : 'md:flex'}`}>
              {primary.map((item) => {
                const on = active === item.href;
                return (
                  <Link key={item.href} href={item.href} aria-current={on ? 'page' : undefined} className="relative whitespace-nowrap rounded-full px-3.5 py-2 text-[13px] font-medium lg:px-4">
                    {on && <motion.span data-vx-motion layoutId="vx-nav" className="absolute inset-0 rounded-full" style={{ background: 'var(--vx-on)' }} transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}
                    <span className="relative" style={{ color: on ? 'var(--vx-on-fg)' : 'var(--vx-ink)', opacity: on ? 1 : 0.75 }}>{item.short}</span>
                  </Link>
                );
              })}
            </nav>

            <div className={`ml-auto flex items-center gap-2 sm:gap-3 ${isAdmin ? '' : 'md:ml-0'}`}>
              <div className="vx-pill flex items-center gap-0.5 p-1">
                {[{ d: false, I: Sun, l: 'Light mode' }, { d: true, I: Moon, l: 'Dark mode' }].map(({ d, I, l }) => (
                  <button key={l} aria-label={l} aria-pressed={dark === d} onClick={() => setTheme(d)} className="grid h-9 w-9 place-items-center rounded-full" style={dark === d ? { background: 'var(--vx-soft)' } : undefined}><I className="h-4 w-4" /></button>
                ))}
              </div>
              <NotificationBell />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="vx-pill flex items-center gap-2 py-1 pl-1 pr-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-3 sm:pr-3" aria-label="Account menu">
                    <span className="grid h-8 w-8 place-items-center rounded-full text-xs font-bold text-white sm:h-9 sm:w-9" style={{ background: 'var(--vx-accent)' }}>{initials}</span>
                    <span className="hidden text-left leading-tight xl:block"><span className="block max-w-[140px] truncate text-xs font-semibold">{displayName}</span><span className="block text-[10px]" style={{ color: 'var(--vx-mute)' }}>{isAdmin ? 'Administrator' : 'Member'}</span></span>
                    <ChevronDown className="hidden h-3.5 w-3.5 opacity-60 sm:block" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel className="truncate">{user.email || (user.username ? `@${user.username}` : '')}</DropdownMenuLabel><DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => router.push('/dashboard/profile')}><User className="mr-2 h-4 w-4" /> Profile</DropdownMenuItem>
                  <DropdownMenuItem onClick={handleSignOut}><LogOut className="mr-2 h-4 w-4" /> Sign out</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
                <SheetTrigger asChild><button className="vx-pill grid h-11 w-11 place-items-center md:hidden" aria-label="Open menu"><Menu className="h-5 w-5" /></button></SheetTrigger>
                <SheetContent side="right" className="w-72 border-sidebar-border bg-sidebar p-0 text-sidebar-foreground">
                  <SheetTitle className="sr-only">Navigation</SheetTitle>
                  <div className="border-b border-sidebar-border p-5"><BrandLogo href="/dashboard" tone="light" size={40} /></div>
                  <ScrollArea className="h-[calc(100%-5rem)] px-3 pb-6">
                    <SheetNav items={primary} active={active} onNavigate={() => setMenuOpen(false)} />
                    {isAdmin && <SheetNav items={adminItems} active={active} label="Management" onNavigate={() => setMenuOpen(false)} />}
                    <button onClick={handleSignOut} className="mt-6 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-sidebar-foreground/70 hover:bg-sidebar-accent/60"><LogOut className="h-4 w-4" />Sign out</button>
                  </ScrollArea>
                </SheetContent>
              </Sheet>
            </div>
          </motion.header>

          <div className="mt-4 flex gap-4 sm:mt-5 lg:gap-6">
            {isAdmin ? (
              <motion.aside data-vx-motion initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, delay: 0.1 }} className="vx-card hidden w-60 shrink-0 flex-col self-stretch p-3 md:flex lg:w-64">
                {/* Nav and Sign out stick together, so the long admin menu can never slide under the Sign out button. */}
                <div className="sticky top-4 flex max-h-[calc(100dvh-2rem)] flex-col overflow-y-auto">
                  <nav aria-label="Sidebar" className="space-y-1">
                    {primary.map((item) => <SideLink key={item.href} item={item} on={active === item.href} />)}
                    <p className="px-3 pb-1 pt-5 text-[10px] font-semibold uppercase tracking-[0.18em]" style={{ color: 'var(--vx-accent)' }}>Management</p>
                    {adminItems.map((item) => <SideLink key={item.href} item={item} on={active === item.href} />)}
                  </nav>
                  <div className="pt-4"><button onClick={handleSignOut} className="flex w-full items-center gap-3 rounded-full px-3 py-2.5 text-sm font-medium" style={{ background: 'var(--vx-soft)' }}><LogOut className="h-4 w-4" />Sign out</button></div>
                </div>
              </motion.aside>
            ) : (
              <motion.aside data-vx-motion initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, delay: 0.1 }} className="sticky top-4 hidden h-fit shrink-0 flex-col gap-4 md:flex">
                <div className="vx-pill flex flex-col gap-1 p-1">
                  {primary.map((item) => {
                    const on = active === item.href;
                    return (
                      <Link key={item.href} href={item.href} aria-label={item.name} title={item.name} className="relative grid h-9 w-9 place-items-center rounded-full">
                        {on && <motion.span data-vx-motion layoutId="vx-rail" className="absolute inset-0 rounded-full" style={{ background: 'var(--vx-on)' }} transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}
                        <item.icon className="relative h-4 w-4" style={{ color: on ? 'var(--vx-on-fg)' : 'var(--vx-ink)' }} />
                      </Link>
                    );
                  })}
                </div>
                <div className="vx-pill flex flex-col p-1">
                  <button aria-label="Sign out" title="Sign out" onClick={handleSignOut} className="grid h-9 w-9 place-items-center rounded-full"><LogOut className="h-4 w-4" /></button>
                </div>
              </motion.aside>
            )}

            <main className="min-w-0 flex-1 pb-4">
              {distributor && !isAdmin && !isActivated(distributor) && pathname !== '/dashboard/activate' && pathname !== '/dashboard/kyc' && (
                <Link href="/dashboard/activate" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-800 dark:border-red-500/40 dark:bg-red-950/40 dark:text-red-200"><span className="sm:hidden">Activate your account to withdraw your earnings.</span><span className="hidden sm:inline">Your account is not activated yet. You can share your links and earn already; earnings are held until you buy a plan (phone number, QR payment verified in 12-24 hours, and documents).</span><span className="font-bold underline underline-offset-4">Activate now</span></Link>
              )}
              {isHome ? children : <div className="vx-panel p-3 sm:p-5 lg:p-6">{children}</div>}
            </main>
          </div>
        </div>
      </div>
    </div>
  );
}

'use client';
import { WalletTransactionsTable } from './WalletTransactionsTable';
import { useEffect, useState } from 'react';
import { apiRequest } from '@/lib/app-auth';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ArrowDownToLine, ArrowUpRight, Coins, Landmark, Loader2, RefreshCcw, WalletCards } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MatchingPanel } from './MatchingPanel';
import { ConvertDialog } from './ConvertDialog';
import { TransferDialog, type TransferLimits } from './TransferDialog';
import { TransferHistory } from './TransferHistory';

type RecordItem = Record<string, any>;
const money = (amount = 0, paise = false) => `₹${(Number(amount || 0) / (paise ? 100 : 1)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value: any) => { const parsed = value?.seconds ? new Date(value.seconds * 1000) : new Date(value); return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleString('en-IN'); };
const statusClass = (status: string) => status === 'paid' || status === 'credited' ? 'bg-emerald-100 text-emerald-700' : status === 'failed' || status === 'refunded' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700';
function SummaryCard({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) { return <Card className="border-none shadow-md"><CardContent className="p-4 sm:p-6"><p className="break-words text-[10px] font-bold uppercase tracking-widest text-muted-foreground sm:text-xs">{label}</p><p className={cn('mt-2 break-words text-xl font-bold font-mono-data sm:text-2xl', accent ? 'text-accent' : 'text-foreground')}>{value}</p></CardContent></Card>; }
function TransactionTable({ items }: { items: RecordItem[] }) { return <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm"><thead className="bg-muted text-left text-xs uppercase tracking-wider text-muted-foreground"><tr><th className="px-3 py-3 sm:px-5 sm:py-4">Transaction</th><th className="px-3 py-3 sm:px-5 sm:py-4">Package</th><th className="px-3 py-3 sm:px-5 sm:py-4">Amount</th><th className="px-3 py-3 sm:px-5 sm:py-4">Status</th><th className="px-3 py-3 sm:px-5 sm:py-4">Date</th></tr></thead><tbody>{items.length ? items.map(item => <tr key={item._id || item.id} className="border-t hover:bg-muted"><td className="px-3 py-3 sm:px-5 sm:py-4"><span className="font-mono-data text-xs">{String(item._id || item.id || '—').slice(0, 18)}</span><p className="text-[10px] text-muted-foreground">{item.razorpayPaymentId || item.distributorId || 'Gateway order'}</p></td><td className="px-3 py-3 sm:px-5 sm:py-4 font-semibold uppercase">{item.packageId || '—'}</td><td className="px-3 py-3 sm:px-5 sm:py-4 font-bold">{money(item.amount, true)}</td><td className="px-3 py-3 sm:px-5 sm:py-4"><Badge className={cn('border-none uppercase text-[10px]', statusClass(item.status))}>{item.status || 'unknown'}</Badge></td><td className="whitespace-nowrap px-5 py-4 text-xs text-muted-foreground">{date(item.capturedAt || item.createdAt)}</td></tr>) : <tr><td colSpan={5} className="px-5 py-12 text-center text-muted-foreground">No payment transactions found.</td></tr>}</tbody></table></div>; }
function CommissionTable({ items }: { items: RecordItem[] }) { return <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm"><thead className="bg-muted text-left text-xs uppercase tracking-wider text-muted-foreground"><tr><th className="px-3 py-3 sm:px-5 sm:py-4">Type / Source</th><th className="px-3 py-3 sm:px-5 sm:py-4">Package / BV</th><th className="px-3 py-3 sm:px-5 sm:py-4">Rate</th><th className="px-3 py-3 sm:px-5 sm:py-4">Income</th><th className="px-3 py-3 sm:px-5 sm:py-4">Date</th></tr></thead><tbody>{items.length ? items.map(item => <tr key={item._id || item.commissionKey} className="border-t hover:bg-muted"><td className="px-3 py-3 sm:px-5 sm:py-4 font-mono-data text-xs"><span className="font-sans font-semibold">{item.commissionType === 'matching' ? 'Matching bonus' : item.commissionType === 'repurchase' ? `Repurchase income · Level ${item.level}` : 'Direct sponsor'}</span><p>{item.sourceUserId || (item.sourceUserIds || []).join(', ') || '—'}</p></td><td className="px-3 py-3 sm:px-5 sm:py-4"><span className="font-semibold uppercase">{item.packageId || (item.commissionType === 'matching' ? 'Matched lots' : '—')}</span><p className="text-xs text-muted-foreground">BV {item.bvAmount || item.bv || 0}</p></td><td className="px-3 py-3 sm:px-5 sm:py-4">{Number(item.commissionRate || 0) * 100}%</td><td className="px-3 py-3 sm:px-5 sm:py-4 font-bold text-emerald-600">+{money(item.commissionAmount)}</td><td className="whitespace-nowrap px-5 py-4 text-xs text-muted-foreground">{date(item.createdAt)}</td></tr>) : <tr><td colSpan={5} className="px-5 py-12 text-center text-muted-foreground">No commission income found.</td></tr>}</tbody></table></div>; }
function WalletShell({ title, description, children }: { title: string; description: string; children: React.ReactNode }) { return <div className="space-y-6 py-2 animate-in fade-in duration-500 sm:space-y-8 sm:py-8"><div className="flex flex-col justify-between gap-4 md:flex-row md:items-center"><div><h1 className="text-2xl font-headline font-bold text-foreground sm:text-3xl lg:text-4xl">{title}</h1><p className="mt-2 text-muted-foreground">{description}</p></div><Button variant="outline" className="rounded-xl font-bold" onClick={() => window.location.reload()}><RefreshCcw className="mr-2 h-4 w-4" />Refresh</Button></div>{children}</div>; }
function LedgerSection({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) { return <Card className="overflow-hidden rounded-xl border-none shadow-xl"><CardHeader className="border-b bg-white p-6"><CardTitle className="flex items-center gap-2 text-xl">{icon}{title}</CardTitle></CardHeader><CardContent className="p-0">{children}</CardContent></Card>; }
function Pager({ page, total, limit, onChange }: { page: number; total: number; limit: number; onChange: (page: number) => void }) { const pages = Math.max(1, Math.ceil(total / limit)); return <div className="flex items-center justify-end gap-3 text-sm text-muted-foreground"><span>Page {page} of {pages}</span><Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</Button><Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</Button></div>; }
function Loading() { return <div className="flex min-h-[60vh] items-center justify-center"><Loader2 className="h-10 w-10 animate-spin text-primary" /></div>; }
function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) { return <Card className="mx-auto mt-16 max-w-md"><CardContent className="space-y-4 p-8 text-center"><p className="font-semibold text-red-600">{message}</p><Button onClick={onRetry}>Try again</Button></CardContent></Card>; }

export function MemberWalletPage() {
  const [result, setResult] = useState<any>(null), [error, setError] = useState(''), [loading, setLoading] = useState(true), [page, setPage] = useState(1);
  const [rate, setRate] = useState(1), [transfers, setTransfers] = useState<any[]>([]), [limits, setLimits] = useState<TransferLimits | null>(null);
  const [convertOpen, setConvertOpen] = useState(false), [transferOpen, setTransferOpen] = useState(false);
  const load = async (nextPage = page) => { try { setResult(await apiRequest(`/api/wallet?page=${nextPage}`)); setPage(nextPage); setError(''); } catch (e: any) { setError(e.message || 'Could not load wallet.'); } finally { setLoading(false); } };
  const loadTransfers = () => apiRequest('/api/wallet/withdraw').then((r) => { setTransfers(r.data || []); setLimits(r.limits); }).catch(() => undefined);
  const refresh = () => { load(); loadTransfers(); };
  useEffect(() => { load(); loadTransfers(); apiRequest('/api/settings').then((v) => setRate(Number(v.data.bvRate || 1))).catch(() => undefined); }, []);
  if (loading) return <Loading />;
  if (error || !result) return <ErrorState message={error || 'Could not load wallet.'} onRetry={() => { setLoading(true); load(); }} />;
  const { balances, totals, transactions, commissions } = result.data;
  const activated = result.data.activated !== false;
  const bvBalance = Number(balances.commissionBvBalance || 0), inrBalance = Number(balances.withdrawableBalance || 0);
  return (
    <WalletShell title="My Wallet" description="Your BV wallet, rupee wallet and transfers">
      <div className="grid grid-cols-1 gap-3 sm:gap-5 md:grid-cols-2">
        <Card className="border-none shadow-md"><CardContent className="space-y-3 p-4 sm:p-6">
          <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">BV wallet</p>
          <p className="font-mono-data text-3xl font-bold text-accent">{bvBalance.toLocaleString('en-IN')} <span className="text-base font-semibold">BV</span></p>
          <p className="text-sm text-muted-foreground">Joining and matching bonuses arrive here. {bvBalance.toLocaleString('en-IN')} BV = {money(bvBalance * rate)} before the 15% deductions (1 BV = ₹{rate.toFixed(2)}).</p>
          {activated ? <Button className="w-full gap-2 sm:w-auto" disabled={bvBalance <= 0} onClick={() => setConvertOpen(true)}><Coins className="h-4 w-4" />Get money to rupee wallet</Button> : <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><p>These earnings are on hold. Activate your account by buying a plan to convert and withdraw them.</p><a href="/dashboard/activate" className="font-semibold underline underline-offset-4">Activate now</a></div>}
        </CardContent></Card>
        <Card className="border-none shadow-md"><CardContent className="space-y-3 p-4 sm:p-6">
          <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Rupee (INR) wallet</p>
          <p className="font-mono-data text-3xl font-bold">{money(inrBalance)}</p>
          <p className="text-sm text-muted-foreground">Real money you can transfer to your bank account or UPI. Up to {money(limits?.max ?? 2500)} per transfer; after a completed transfer the next one opens after 12 hours.</p>
          <Button className="w-full gap-2 sm:w-auto" disabled={inrBalance <= 0} onClick={() => setTransferOpen(true)}><Landmark className="h-4 w-4" />Transfer to bank account</Button>
        </CardContent></Card>
      </div>

      {limits?.locked && <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">{limits.hasOpenRequest ? 'Your transfer request is waiting to be processed. You can request again once it is completed.' : `Next transfer available after ${limits.lockedUntil ? new Date(limits.lockedUntil).toLocaleString('en-IN') : ''}.`}</div>}

      <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3">
        <SummaryCard label="Purchased / Product BV, not withdrawable" value={Number(balances.purchasedBvBalance || 0).toLocaleString('en-IN')} />
        <SummaryCard label="Shopping wallet" value={money(balances.shoppingWallet)} />
        <SummaryCard label="Personal commissions" value={money(totals.personalCommissions)} />
      </div>

      <TransferHistory transfers={transfers} />
      <LedgerSection title="Payment transactions" icon={<ArrowUpRight className="h-5 w-5 text-primary" />}><TransactionTable items={transactions} /></LedgerSection>
      <LedgerSection title="Commission income" icon={<ArrowDownToLine className="h-5 w-5 text-emerald-600" />}><CommissionTable items={commissions} /></LedgerSection>
      <Pager page={page} total={Math.max(result.pagination.transactionCount, result.pagination.commissionCount)} limit={result.pagination.limit} onChange={load} />
      <WalletTransactionsTable endpoint="/api/wallet/transactions" />

      <ConvertDialog open={convertOpen} onOpenChange={setConvertOpen} bvBalance={bvBalance} rate={rate} onDone={refresh} />
      <TransferDialog open={transferOpen} onOpenChange={setTransferOpen} balance={inrBalance} limits={limits} onDone={refresh} />
    </WalletShell>
  );
}
export function AdminWalletPage(){const[result,setResult]=useState<any>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[page,setPage]=useState(1);const load=async(nextPage=page)=>{setLoading(true);try{setResult(await apiRequest(`/api/admin/wallet?page=${nextPage}`));setPage(nextPage)}catch(e:any){setError(e.message)}finally{setLoading(false)}};useEffect(()=>{load()},[]);if(loading)return <Loading/>;if(error)return <ErrorState message={error} onRetry={load}/>;const{admin,company,transactions,commissions}=result.data;return <WalletShell title="Wallets & Income" description="Separate Admin earnings from the complete organization ledger"><section><div className="mb-4 flex items-center gap-2"><WalletCards className="h-5 w-5 text-primary"/><h2 className="text-xl font-bold">Admin personal wallet</h2></div><div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-5"><SummaryCard label="Purchased / Product BV" value={String(admin.balances.purchasedBvBalance)}/><SummaryCard label="Earned commission BV" value={String(admin.balances.commissionBvBalance)} accent/><SummaryCard label="Converted INR wallet" value={money(admin.balances.convertedIncentiveBalance)}/><SummaryCard label="Shopping wallet" value={money(admin.balances.shoppingWallet)}/><SummaryCard label="Personal commissions" value={money(admin.totals.creditedIncome)}/></div></section><LedgerSection title="Admin payment transactions" icon={<ArrowUpRight className="h-5 w-5 text-primary"/>}><TransactionTable items={admin.transactions}/></LedgerSection><LedgerSection title="Admin commission income" icon={<ArrowDownToLine className="h-5 w-5 text-emerald-600"/>}><CommissionTable items={admin.commissions}/></LedgerSection><section><div className="mb-4 flex items-center gap-2"><WalletCards className="h-5 w-5 text-accent"/><h2 className="text-xl font-bold">Company / organization balance</h2></div><div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-5"><SummaryCard label="Gross paid sales" value={money(company.grossSales,true)}/><SummaryCard label="Credited commissions" value={money(company.creditedCommissions)}/><SummaryCard label="Company net balance" value={money(company.netBalance)} accent/><SummaryCard label="Pending transactions" value={String(company.pendingCount)}/><SummaryCard label="Failed/refunded" value={String(company.failedOrRefundedCount)}/></div></section><LedgerSection title="Company transaction ledger" icon={<ArrowUpRight className="h-5 w-5 text-primary"/>}><TransactionTable items={transactions}/></LedgerSection><LedgerSection title="Organization commission ledger" icon={<ArrowDownToLine className="h-5 w-5 text-emerald-600"/>}><CommissionTable items={commissions}/></LedgerSection><Pager page={page} total={Math.max(result.pagination.transactionCount,result.pagination.commissionCount)} limit={result.pagination.limit} onChange={load}/></WalletShell>;}

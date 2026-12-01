'use client';

import { useEffect, useState } from 'react';
import { useAuth, useUser, useFirestore, useCollection, useMemoFirebase, doc, getDoc, updateDoc, collection, query, where, serverTimestamp } from '@/lib/app-auth';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { 
  ShieldCheck, 
  CheckCircle2, 
  XCircle, 
  Clock, 
  ExternalLink,
  Search,
  MapPin,
  Loader2
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { openKycDocument } from '@/lib/kyc-view';
import { cn } from '@/lib/utils';

type Member = { name: string; email?: string };

// Looks up the member behind each submission so cards show a name instead of an ID.
function useMemberNames(ids: string[]) {
  const [members, setMembers] = useState<Record<string, Member>>({});
  const key = ids.join('|');
  useEffect(() => {
    let live = true;
    const missing = ids.filter((id) => !members[id]);
    if (!missing.length) return;
    Promise.all(missing.map(async (id) => {
      try { const r = await getDoc(doc({}, 'distributors', id)); const d: any = r.exists() ? r.data() : null; return [id, { name: d?.name || 'Unknown member', email: d?.email }] as const; }
      catch { return [id, { name: 'Unknown member' }] as const; }
    })).then((rows) => { if (live) setMembers((m) => ({ ...m, ...Object.fromEntries(rows) })); });
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return members;
}

const reviewedOn = (v: any) => { const d = v?.toDate ? v.toDate() : v ? new Date(v) : null; return d && !isNaN(d.getTime()) ? d.toLocaleDateString() : 'Recently'; };

export default function KYCReviewQueue() {
  const auth = useAuth();
  const { user } = useUser(auth);
  const db = useFirestore();
  const { toast } = useToast();

  const [processingId, setProcessingId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  const submissionsQuery = useMemoFirebase(() => (
    db && user ? query(collection(db, 'kycSubmissions'), where('sponsorId', '==', user.uid)) : null
  ), [db, user?.uid]);
  
  const { data: submissions, loading } = useCollection(submissionsQuery, 'reviews');

  // A reviewer never reviews their own KYC here, so their own record is left out.
  const others = (submissions || []).filter((s: any) => s.distributorId !== user?.uid);
  const members = useMemberNames(Array.from(new Set(others.map((s: any) => String(s.distributorId)))));
  const nameOf = (s: any) => members[s.distributorId]?.name || 'Loading...';
  const term = searchTerm.trim().toLowerCase();
  const matches = (s: any) => !term || `${nameOf(s)} ${members[s.distributorId]?.email || ''} ${s.distributorId}`.toLowerCase().includes(term);
  const pendingSubmissions = others.filter((s: any) => s.status === 'pending' && matches(s));
  const historySubmissions = others.filter((s: any) => s.status !== 'pending' && matches(s));

  async function handleKYCDecision(submissionId: string, status: 'verified' | 'rejected', reason?: string) {
    if (!db || !user) return;
    setProcessingId(submissionId);
    
    try {
      const submissionRef = doc(db, 'kycSubmissions', submissionId);
      await updateDoc(submissionRef, {
        status,
        reviewedBy: user.uid,
        reviewedAt: serverTimestamp(),
        rejectionReason: reason || null
      });

      toast({
        title: `KYC ${status === 'verified' ? 'Approved' : 'Rejected'}`,
        description: 'The distributor has been notified of your decision.',
      });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Action failed', description: e.message });
    } finally {
      setProcessingId(null);
    }
  }

  if (loading) return (
    <div className="flex items-center justify-center p-12 min-h-[60vh]">
      <Loader2 className="w-10 h-10 animate-spin text-primary" />
    </div>
  );

  return (
    <div className="max-w-6xl mx-auto py-8 space-y-10 animate-in fade-in duration-700">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-card p-4 sm:p-8 sm:gap-6 rounded-2xl shadow-sm border border-muted">
        <div className="space-y-2">
          <h1 className="text-2xl font-headline font-bold text-primary sm:text-4xl">Network KYC Reviews</h1>
          <p className="text-muted-foreground font-medium flex items-center gap-2">
            <Clock className="w-4 h-4 text-[hsl(var(--status-pending))]" />
            Process identity verifications for your personally referred members.
          </p>
        </div>
        
        <div className="relative w-full md:w-80">
          <Search className="absolute left-4 top-3.5 w-4 h-4 text-muted-foreground" />
          <Input 
            placeholder="Search by name..." 
            className="pl-12 h-11 sm:h-14 rounded-2xl border-muted bg-background font-medium"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-6">
        <div className="flex items-center justify-between px-4">
          <h3 className="font-headline text-2xl font-bold text-primary flex items-center gap-3">
            Pending Approval
            <Badge className="bg-primary text-primary-foreground font-mono-data rounded-full h-6 px-2">
              {pendingSubmissions.length}
            </Badge>
          </h3>
        </div>

        {pendingSubmissions.length === 0 ? (
          <Card className="border-none shadow-xl bg-card/50 p-8 sm:p-20 text-center rounded-2xl border-2 border-dashed border-muted">
            <CardContent className="space-y-4">
              <div className="w-20 h-20 bg-card rounded-2xl flex items-center justify-center text-muted-foreground mx-auto shadow-sm">
                <CheckCircle2 className="w-10 h-10" />
              </div>
              <p className="text-muted-foreground font-medium italic text-lg">Your verification queue is currently empty.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-6">
            {pendingSubmissions.map((sub) => (
              <Card key={sub.id} className="border border-muted shadow-xl rounded-2xl bg-card overflow-hidden group">
                <CardContent className="p-4 sm:p-8 flex flex-col lg:flex-row items-center justify-between gap-5 sm:gap-8">
                  <div className="flex w-full min-w-0 items-center gap-3 sm:gap-6 flex-1">
                    <Avatar className="h-14 w-14 sm:h-20 sm:w-20 shrink-0 border-4 border-background shadow-md">
                      <AvatarImage src={`https://api.dicebear.com/7.x/avataaars/svg?seed=${sub.distributorId}`} />
                      <AvatarFallback>DS</AvatarFallback>
                    </Avatar>
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <h4 className="text-lg sm:text-2xl font-headline font-bold text-foreground">{nameOf(sub)}</h4>
                        <Badge variant="outline" className="font-mono-data text-[10px] tracking-widest text-muted-foreground border-muted">
                          SUBMITTED: {new Date(sub.submittedAt).toLocaleDateString()}
                        </Badge>
                      </div>
                      <p className="text-muted-foreground font-medium flex flex-wrap items-center gap-x-4 gap-y-1 text-sm sm:text-base">
                        <span className="flex items-center gap-1"><ShieldCheck className="w-4 h-4 text-primary" /> {sub.idType ? `${String(sub.idType).toUpperCase()}: ` : 'ID: '}{sub.idNumber}</span>
                        <span className="flex items-center gap-1"><MapPin className="w-4 h-4 text-primary" /> {sub.addressProofType ? `${String(sub.addressProofType).toUpperCase()} ${sub.addressProofNumber || ''} · ` : ''}{String(sub.address || '').slice(0, 30)}...</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
                    {(['idProof', 'addressProof', 'selfie'] as const).map((docType) => sub[docType] ? (
                      <Button key={docType} type="button" variant="outline" onClick={() => openKycDocument(sub.id, docType).catch((e: any) => toast({ variant: 'destructive', title: 'Could not open document', description: e.message }))} className="h-14 px-4 rounded-2xl gap-2 font-bold flex-1 lg:flex-none border-muted hover:bg-background">
                        <ExternalLink className="w-4 h-4" /> {docType === 'idProof' ? 'ID' : docType === 'addressProof' ? 'Address' : 'Selfie'}
                      </Button>
                    ) : null)}
                    <Button 
                      variant="destructive" 
                      className="h-11 sm:h-14 px-4 sm:px-6 rounded-2xl gap-2 font-bold flex-1 lg:flex-none shadow-lg shadow-destructive/20"
                      onClick={() => handleKYCDecision(sub.id, 'rejected', 'Documents are blurry or invalid.')}
                      disabled={processingId === sub.id}
                    >
                      <XCircle className="w-4 h-4" /> Reject
                    </Button>
                    <Button 
                      className="h-11 sm:h-14 px-4 sm:px-8 rounded-2xl gap-2 font-bold flex-1 lg:flex-none bg-primary hover:bg-primary/90 shadow-lg shadow-primary/20"
                      onClick={() => handleKYCDecision(sub.id, 'verified')}
                      disabled={processingId === sub.id}
                    >
                      {processingId === sub.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                      Approve
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {historySubmissions.length > 0 && (
        <div className="space-y-6 pt-10 border-t border-muted">
          <h3 className="font-headline text-2xl font-bold text-primary px-4">Verification History</h3>
          <Card className="border border-muted shadow-xl rounded-2xl bg-card overflow-hidden">
            <CardContent className="p-0">
              <div className="divide-y divide-muted">
                {historySubmissions.map((sub) => (
                  <div key={sub.id} className="p-4 sm:p-6 flex flex-wrap items-center justify-between gap-3 hover:bg-background transition-colors">
                    <div className="flex items-center gap-4">
                      <div className={cn(
                        "p-2 rounded-xl shadow-sm bg-background",
                        sub.status === 'verified' ? 'text-primary' : 'text-destructive'
                      )}>
                        {sub.status === 'verified' ? <CheckCircle2 className="w-5 h-5" /> : <XCircle className="w-5 h-5" />}
                      </div>
                      <div>
                        <p className="font-bold text-foreground">{nameOf(sub)}</p>
                        <p className="text-xs text-muted-foreground font-medium">{members[sub.distributorId]?.email ? `${members[sub.distributorId]?.email} · ` : ''}Reviewed on {reviewedOn(sub.reviewedAt)}</p>
                      </div>
                    </div>
                    <Badge className={cn(
                      "font-bold uppercase tracking-widest text-[10px] px-3",
                      sub.status === 'verified' ? 'bg-primary text-primary-foreground' : 'bg-destructive text-white'
                    )}>
                      {sub.status.toUpperCase()}
                    </Badge>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

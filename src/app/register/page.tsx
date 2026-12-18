'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth, useFirestore, doc, getDoc, registerWithUsername } from '@/lib/app-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { CheckCircle2, AlertCircle, Loader2, Eye, EyeOff } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { AuthShell } from '@/components/layout/AuthShell';
import { BRAND } from '@/lib/brand';
import { isValidUsername, normalizeUsername, USERNAME_HINT } from '@/lib/username';

function normalizeReferralCode(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return '';

  try {
    // Accept a shared referral URL, e.g. /register?ref=ADMIN-1CIUN.
    const parsed = new URL(trimmed, typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
    const referralEntry = Array.from(parsed.searchParams.entries())
      .find(([key]) => key.toLowerCase() === 'ref');
    const referralFromUrl = referralEntry?.[1];
    if (referralFromUrl) return referralFromUrl.trim().toUpperCase().replace(/^OJAS-/, 'SJAPL-');
  } catch {
    // Treat non-URL input as a referral code below.
  }

  // Codes issued before the rebrand started with OJAS-; they now start with SJAPL-.
  return trimmed.toUpperCase().replace(/^OJAS-/, 'SJAPL-');
}

function RegisterPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();
  const auth = useAuth();
  const db = useFirestore();

  const placementUnder = searchParams.get('under') || '';

  const [loading, setLoading] = useState(false);
  const [refCode, setRefCode] = useState(normalizeReferralCode(searchParams.get('ref') || ''));
  const [sponsorData, setSponsorData] = useState<any>(null);
  const [sponsorPosition, setSponsorPosition] = useState<'left' | 'right' | null>(null);
  const [kycError, setKycError] = useState<string | null>(null);
  const [validatingRef, setValidatingRef] = useState(false);

  const [username, setUsername] = useState('');
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState('');
  const referralValidationId = useRef(0);

  useEffect(() => {
    const storedRef = localStorage.getItem('sponsorId');
    if (!searchParams.get('ref') && storedRef) {
      setRefCode(normalizeReferralCode(storedRef));
    }
  }, []);

  useEffect(() => {
    if (!db) return;

    if (refCode.length >= 5) {
      setSponsorData(null);
      setSponsorPosition(null);
      validateReferral(refCode);
    } else {
      referralValidationId.current += 1;
      setSponsorData(null);
      setSponsorPosition(null);
      setKycError(null);
    }
  }, [refCode]);

  useEffect(() => {
    const u = normalizeUsername(username);
    if (!u) { setUsernameStatus('idle'); return; }
    if (!isValidUsername(u)) { setUsernameStatus('invalid'); return; }
    setUsernameStatus('checking');
    const t = setTimeout(() => {
      fetch(`/api/auth/check-username?u=${encodeURIComponent(u)}`).then((r) => r.json()).then((r) => setUsernameStatus(r.status)).catch(() => setUsernameStatus('idle'));
    }, 400);
    return () => clearTimeout(t);
  }, [username]);

  async function validateReferral(code: string) {
    if (!db) return;
    const normalizedCode = normalizeReferralCode(code);
    if (!normalizedCode) return;
    const validationId = ++referralValidationId.current;
    setValidatingRef(true);
    setKycError(null);
    try {
      const refSnap = await getDoc(doc(db, 'referralCodes', normalizedCode));
      if (validationId !== referralValidationId.current) return;
      if (refSnap.exists()) {
        const referral = refSnap.data();
        const owner = { uid: referral.ownerId, name: referral.ownerName || 'SJAPL Member', rank: referral.ownerRank, activated: referral.ownerActivated };
        if (!owner.uid) {
          setSponsorData(null); setSponsorPosition(null);
          setKycError('Invalid referral: Sponsor profile not found.');
        } else if (owner.rank === 'Admin' || owner.activated) {
          setSponsorData(owner);
          setSponsorPosition(referral.position || null);
        } else {
          setSponsorData(null); setSponsorPosition(null);
          setKycError('This referral code is not active yet. The sponsor must activate their account first.');
        }
      } else {
        setSponsorData(null); setSponsorPosition(null);
        setKycError('Referral code not found. Please double check the code.');
      }
    } catch (e: any) {
      if (validationId !== referralValidationId.current) return;
      console.error('Referral validation error:', e);
      setSponsorData(null); setSponsorPosition(null);
      setKycError(e.code === 'permission-denied' ? 'Unable to verify sponsor due to security restrictions. Please contact admin.' : 'An error occurred while validating the referral code.');
    } finally {
      setValidatingRef(false);
    }
  }

  async function createAccount() {
    if (!auth || !sponsorData?.uid) return;
    setLoading(true);
    try {
      const userCredential = await registerWithUsername(auth, normalizeUsername(username), password, name.trim());
      const user = userCredential.user;

      const token = await user.getIdToken(true);
      const response = await fetch('/api/network/provision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: name.trim(), username: normalizeUsername(username), sponsorCode: refCode, registrationType: 'referral', placementUnder, sponsorPosition }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not create your network profile.');

      toast({ title: 'Welcome aboard!', description: 'Your account is ready. Activate it from your dashboard to start earning.' });
      router.push('/dashboard');
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Registration failed', description: e.message });
      setLoading(false);
    }
  }

  return (
    <AuthShell wide>
      <Card className="border-border/60 shadow-xl overflow-hidden">
        <CardHeader className="space-y-2 p-6 sm:p-8 bg-secondary/50 border-b">
          <CardTitle className="text-3xl text-primary">Join {BRAND.short}</CardTitle>
          <CardDescription>Free registration. Activate your account from the dashboard once you are in.</CardDescription>
        </CardHeader>
        <CardContent className="p-6 sm:p-8">
          <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="space-y-2">
              <Label htmlFor="name" className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Full Name</Label>
              <Input id="name" value={name} onChange={e => setName(e.target.value)} placeholder="John Doe" className="h-11" />
            </div>

            <div className="space-y-2">
              <Label htmlFor="username" className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Username</Label>
              <Input id="username" autoCapitalize="none" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} placeholder="e.g. john_doe" className="h-11" />
              <p className={`text-xs ${usernameStatus === 'taken' || usernameStatus === 'invalid' ? 'text-destructive' : usernameStatus === 'available' ? 'text-green-600' : 'text-muted-foreground'}`}>
                {usernameStatus === 'taken' ? 'This username is already taken.' : usernameStatus === 'available' ? 'Username is available.' : usernameStatus === 'checking' ? 'Checking…' : USERNAME_HINT}
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="refCode" className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Referral Code</Label>
              <div className="relative">
                <Input
                  id="refCode"
                  value={refCode}
                  onChange={(e) => setRefCode(e.target.value)}
                  onBlur={() => setRefCode(normalizeReferralCode(refCode))}
                  placeholder="Enter code or referral link"
                  className="h-11 uppercase font-mono-data"
                />
                {validatingRef && <Loader2 className="absolute right-4 top-3 w-5 h-5 animate-spin text-muted-foreground" />}
              </div>
            </div>

            {sponsorData ? (
              <Alert className="bg-primary/5 border-primary/20 rounded-lg">
                <CheckCircle2 className="h-4 w-4 text-primary" />
                <AlertTitle className="text-primary font-bold">Valid Sponsor</AlertTitle>
                <AlertDescription className="text-primary/80">
                  You are being referred by <strong>{sponsorData.name}</strong> on the <strong>{sponsorPosition}</strong> branch.
                </AlertDescription>
              </Alert>
            ) : (refCode.length >= 5 || kycError) && !validatingRef ? (
              <Alert variant="destructive" className="rounded-lg shadow-lg shadow-destructive/10">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle className="font-bold">{kycError?.includes('activate') ? 'Sponsor unavailable' : 'Invalid Referral'}</AlertTitle>
                <AlertDescription>{kycError || 'A valid referral code is mandatory to join.'}</AlertDescription>
              </Alert>
            ) : null}

            <div className="space-y-2">
              <Label htmlFor="password" className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Password</Label>
              <div className="relative">
                <Input id="password" type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} className="h-11 pr-12" />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword(value => !value)}
                  className="absolute right-0 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
              <p className="text-xs text-muted-foreground">At least 6 characters.</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="password2" className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Retype Password</Label>
              <Input id="password2" type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password2} onChange={e => setPassword2(e.target.value)} className="h-11" />
              {password2 && password2 !== password && <p className="text-xs text-destructive">Passwords do not match.</p>}
            </div>

            <p className="text-center text-sm text-muted-foreground">Already have an account? <a href="/login" className="font-semibold text-primary underline underline-offset-4">Sign in</a></p>

            <div className="flex gap-4">
              <Button variant="ghost" onClick={() => router.push('/join')} className="h-12 px-6" disabled={loading}>Back</Button>
              <Button
                onClick={createAccount}
                disabled={loading || validatingRef || !sponsorData || !name.trim() || usernameStatus !== 'available' || password.length < 6 || password !== password2}
                className="flex-1 h-12 font-semibold gap-2"
              >
                {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Create account'}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </AuthShell>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="animate-spin rounded-full h-12 w-12 border-4 border-primary border-t-transparent" /></div>}>
      <RegisterPageContent />
    </Suspense>
  );
}

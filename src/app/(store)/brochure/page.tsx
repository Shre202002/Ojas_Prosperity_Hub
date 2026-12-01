import type { Metadata } from 'next';
import { Download, Eye, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Container, PageHero } from '@/components/store/PageParts';
import { BRAND } from '@/lib/brand';

export const metadata: Metadata = {
  title: 'Download our brochure',
  description: `Download the ${BRAND.name} business plan brochure in English or Hindi.`,
  alternates: { canonical: '/brochure' },
};

const FILES = [
  { lang: 'English', native: 'English', href: '/assets/Brosher/SJANPL-Business-Plan-English.pdf', note: 'Business plan brochure, 39 pages' },
  { lang: 'Hindi', native: 'हिन्दी', href: '/assets/Brosher/SJANPL-Business-Plan-Hindi.pdf', note: 'व्यापार योजना ब्रोशर, 39 पृष्ठ' },
] as const;

export default function BrochurePage() {
  return (
    <>
      <PageHero title="Download our brochure" intro="Choose your language. The brochure explains our products, the business plan and how to join." />
      <Container className="py-14">
        <div className="mx-auto grid max-w-3xl gap-6 sm:grid-cols-2">
          {FILES.map((f) => (
            <section key={f.lang} aria-labelledby={`b-${f.lang}`} className="flex flex-col items-center gap-4 rounded-2xl border bg-card p-8 text-center shadow-sm">
              <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary"><FileText className="h-7 w-7" aria-hidden /></span>
              <div>
                <h2 id={`b-${f.lang}`} className="font-headline text-2xl font-semibold text-primary">{f.native}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{f.note}</p>
                <p className="text-xs text-muted-foreground">PDF · about 25 MB</p>
              </div>
              <div className="flex w-full flex-col gap-2">
                <Button asChild className="w-full gap-2"><a href={f.href} download><Download className="h-4 w-4" />Download in {f.lang}</a></Button>
                <Button asChild variant="outline" className="w-full gap-2"><a href={f.href} target="_blank" rel="noopener noreferrer"><Eye className="h-4 w-4" />View online</a></Button>
              </div>
            </section>
          ))}
        </div>
      </Container>
    </>
  );
}

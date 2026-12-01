import { Skeleton } from '@/components/ui/skeleton';

function NodeSkeleton() {
  return (
    <div className="w-44 space-y-3 rounded-2xl border bg-card p-3.5 shadow-sm sm:w-56">
      <div className="flex items-center gap-2.5">
        <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
        <div className="flex-1 space-y-1.5"><Skeleton className="h-3 w-24" /><Skeleton className="h-2.5 w-14" /></div>
      </div>
      <Skeleton className="h-5 w-20 rounded-full" />
      <Skeleton className="h-10 w-full rounded-xl" />
      <Skeleton className="h-8 w-full rounded-lg" />
    </div>
  );
}

/** Placeholder shaped like the genealogy tree (toolbar + root + two children) while the data loads. */
export function TreeSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading network" className="p-2 sm:p-6">
      <span className="sr-only">Loading your network…</span>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-5 w-64 max-w-full" />
        <div className="flex gap-2"><Skeleton className="h-10 w-24 rounded-lg sm:h-8" /><Skeleton className="h-10 w-24 rounded-lg sm:h-8" /><Skeleton className="h-10 w-28 rounded-lg sm:h-8" /></div>
      </div>
      <div className="flex flex-col items-center gap-8 overflow-hidden rounded-2xl border bg-muted/30 p-4 sm:p-8">
        <NodeSkeleton />
        <div className="flex gap-3 sm:gap-8"><NodeSkeleton /><NodeSkeleton /></div>
      </div>
    </div>
  );
}

/** Whole My Network page placeholder (heading, notice, tree card). */
export function NetworkPageSkeleton() {
  return (
    <div className="space-y-5 py-2 sm:space-y-8 sm:py-8" role="status" aria-busy="true" aria-label="Loading your network">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div className="space-y-3"><Skeleton className="h-8 w-48 sm:h-10 sm:w-64" /><Skeleton className="h-4 w-72 max-w-full" /></div>
        <Skeleton className="h-10 w-full rounded-xl md:w-80" />
      </div>
      <Skeleton className="h-12 w-full rounded-2xl sm:w-96" />
      <div className="overflow-hidden rounded-2xl border bg-card/50 shadow-xl">
        <div className="space-y-2 border-b bg-card p-4 sm:p-6"><Skeleton className="h-6 w-48" /><Skeleton className="h-4 w-80 max-w-full" /></div>
        <TreeSkeleton />
      </div>
    </div>
  );
}

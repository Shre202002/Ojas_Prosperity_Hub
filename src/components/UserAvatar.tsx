'use client';

import { useMemo, type CSSProperties } from 'react';
import NiceAvatar, { genConfig } from 'react-nice-avatar';
import { cn } from '@/lib/utils';

/** Cartoon avatar drawn locally (react-nice-avatar). The same seed (e.g. the member's uid) always gives the same face. Size and ring come from the caller. */
export function UserAvatar({ seed, className, style }: { seed: string; className?: string; style?: CSSProperties }) {
  const config = useMemo(() => genConfig(seed || 'member'), [seed]);
  return <NiceAvatar {...config} className={cn('shrink-0 rounded-full', className)} style={style as Record<string, string | number> | undefined} />;
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { apiRequest } from '@/lib/app-auth';

type Item = { id: string; title: string; body: string; link: string; read: boolean; createdAt: string };

/** Bell with an unread badge; opening it lists the latest in-app notifications (transfer paid/rejected, new transfer requests for admins). */
export function NotificationBell() {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => apiRequest('/api/notifications').then((r) => { setItems(r.data || []); setUnread(Number(r.unread || 0)); }).catch(() => undefined), []);
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o && unread) apiRequest('/api/notifications', 'POST').then(() => setUnread(0)).catch(() => undefined); }}>
      <PopoverTrigger asChild>
        <button className="vx-pill relative grid h-11 w-11 place-items-center" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
          <Bell className="h-5 w-5" />
          {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-[11px] font-bold leading-none text-white" aria-hidden>{unread > 9 ? '9+' : unread}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-1.5rem))] p-0">
        <p className="border-b px-4 py-3 text-sm font-semibold">Notifications</p>
        <div className="max-h-[60dvh] divide-y overflow-y-auto">
          {items.length === 0 && <p className="px-4 py-8 text-center text-sm text-muted-foreground">No notifications yet.</p>}
          {items.map((n) => (
            <button key={n.id} type="button" onClick={() => { setOpen(false); if (n.link) router.push(n.link); }} className={`block w-full px-4 py-3 text-left text-sm hover:bg-muted ${n.read ? '' : 'bg-primary/5'}`}>
              <span className="block font-semibold">{n.title}</span>
              <span className="mt-0.5 block text-muted-foreground">{n.body}</span>
              <span className="mt-1 block text-[11px] text-muted-foreground">{new Date(n.createdAt).toLocaleString('en-IN')}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

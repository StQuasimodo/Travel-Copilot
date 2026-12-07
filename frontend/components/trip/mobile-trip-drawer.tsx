'use client';

import { ChevronUp } from 'lucide-react';
import { useId, useState } from 'react';

import { cn } from '@/lib/utils';

export function MobileTripDrawer({
  title,
  subtitle,
  children,
  covered,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  covered: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);

  return (
    <div hidden={covered} className="glass-panel fixed inset-x-0 bottom-[var(--mobile-nav-height)] z-30 rounded-t-xl md:hidden">
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        aria-controls={id}
        className="flex min-h-14 w-full items-center justify-between gap-3 px-4 text-left"
      >
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-medium text-fg">{title}</span>
          {subtitle ? <span className="tabular mt-0.5 block truncate text-[11px] text-fg-muted">{subtitle}</span> : null}
        </span>
        <ChevronUp className={cn('size-4 shrink-0 text-fg-muted transition-transform duration-fast', open && 'rotate-180')} aria-hidden />
      </button>
      <div id={id} inert={!open} aria-hidden={!open} className="mobile-drawer-content scrollbar-slim glass-panel-solid absolute inset-x-0 bottom-full max-h-[min(55dvh,28rem)] overflow-y-auto rounded-t-xl border-b border-line p-4" data-open={open}>
        {children}
      </div>
    </div>
  );
}

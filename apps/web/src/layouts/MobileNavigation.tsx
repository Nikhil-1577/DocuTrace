import { Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrandMark } from '../components/ui';
import { SidebarNavLinks } from './AppSidebar';
import { UserMenu } from './UserMenu';

export function MobileNavigation() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;

    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <>
      <header className="lg:hidden sticky top-0 z-30 h-14 px-3 sm:px-5 flex items-center justify-between gap-2 bg-[var(--dt-surface)] border-b border-[var(--dt-border)]">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={open}
            aria-controls="mobile-nav-drawer"
            className="flex h-11 w-11 items-center justify-center rounded-[var(--dt-radius-sm)] text-[var(--dt-text-secondary)] hover:bg-[var(--dt-surface-subtle)] hover:text-[var(--dt-text-primary)] transition-colors cursor-pointer shrink-0"
          >
            <Menu className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
          </button>
          <BrandMark size="sm" />
        </div>

        <div className="shrink-0">
          <UserMenu compact />
        </div>
      </header>

      {open && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            aria-hidden="true"
            onClick={() => setOpen(false)}
            className="fixed inset-0 bg-[#16181a]/30 transition-opacity"
          />

          <div
            id="mobile-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Workspace navigation"
            className="relative w-[min(288px,85vw)] max-w-full bg-[var(--dt-surface-subtle)] border-r border-[var(--dt-border)] shadow-[var(--dt-shadow-md)] flex flex-col h-full z-10"
          >
            <div className="h-14 px-4 flex items-center justify-between border-b border-[var(--dt-border)] bg-[var(--dt-surface)]">
              <BrandMark size="sm" />
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close navigation menu"
                className="flex h-11 w-11 items-center justify-center rounded-[var(--dt-radius-sm)] text-[var(--dt-text-secondary)] hover:bg-[var(--dt-surface-subtle)] hover:text-[var(--dt-text-primary)] transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 flex flex-col justify-between p-3.5 overflow-y-auto">
              <div>
                <p className="px-3 mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--dt-text-muted)]">
                  Workspace
                </p>
                <SidebarNavLinks onNavigate={() => setOpen(false)} />
              </div>

              <div className="mt-6 px-3 py-3 rounded-[var(--dt-radius-md)] bg-[var(--dt-surface)] border border-[var(--dt-border)]">
                <p className="text-[12px] font-medium text-[var(--dt-text-primary)]">
                  Phase 3 Active
                </p>
                <p className="mt-1 text-[12px] leading-snug text-[var(--dt-text-muted)]">
                  Extraction, chunking, embeddings &amp; semantic search are live. AI chat arrives in Phase 4.
                </p>
              </div>
            </div>

            <div className="p-2.5 border-t border-[var(--dt-border)] bg-[var(--dt-surface)]">
              <UserMenu />
            </div>
          </div>
        </div>
      )}
    </>
  );
}


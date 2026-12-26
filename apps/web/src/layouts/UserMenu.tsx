import clsx from 'clsx';
import { ChevronUp, LogOut, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../components/ui';
import { useAuth } from '../features/auth/AuthContext';

function getInitials(email: string): string {
  const local = email.split('@')[0] ?? 'U';
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
  }
  return local.slice(0, 2).toUpperCase();
}

export function UserMenu({ compact = false }: { compact?: boolean }) {
  const { user, logout } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(event: MouseEvent): void {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (!user) return null;

  async function handleLogout(): Promise<void> {
    setSigningOut(true);
    try {
      await logout();
      notify({
        variant: 'info',
        title: 'Signed out',
        description: 'Your session has been securely revoked.',
      });
      navigate('/login', { replace: true });
    } catch {
      notify({
        variant: 'error',
        title: 'Could not reach server',
        description: 'Your local session was cleared. Please sign in again.',
      });
      navigate('/login', { replace: true });
    } finally {
      setSigningOut(false);
      setOpen(false);
    }
  }

  const initials = getInitials(user.email);

  return (
    <div ref={containerRef} className="relative w-full">
      {open && (
        <div
          role="menu"
          aria-label="Account menu"
          className={clsx(
            'absolute z-40 min-w-[228px] rounded-[var(--dt-radius-md)]',
            'bg-[var(--dt-surface)] border border-[var(--dt-border)] shadow-[var(--dt-shadow-md)] py-1.5',
            compact ? 'right-0 top-[calc(100%+8px)]' : 'left-0 right-0 bottom-[calc(100%+8px)]',
          )}
        >
          <div className="px-3.5 py-2.5 border-b border-[var(--dt-border-subtle)]">
            <p className="text-[11.5px] font-medium text-[var(--dt-text-muted)] uppercase tracking-[0.04em]">
              Signed in as
            </p>
            <p className="mt-0.5 text-[13.5px] font-medium text-[var(--dt-text-primary)] truncate">
              {user.email}
            </p>
          </div>

          <div className="px-3.5 py-2 flex items-center gap-2 text-[12px] text-[var(--dt-text-muted)] border-b border-[var(--dt-border-subtle)]">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--dt-success)] shrink-0" strokeWidth={1.85} />
            <span>Active rotating session</span>
          </div>

          <div className="p-1">
            <button
              type="button"
              role="menuitem"
              disabled={signingOut}
              onClick={() => void handleLogout()}
              className={clsx(
                'w-full flex items-center gap-2.5 px-2.5 min-h-[40px] rounded-[var(--dt-radius-xs)]',
                'text-[13.5px] font-medium text-[var(--dt-error)] hover:bg-[var(--dt-error-bg)]',
                'transition-colors cursor-pointer disabled:opacity-60',
              )}
            >
              <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={compact ? `Account menu for ${user.email}` : undefined}
        className={clsx(
          'flex items-center gap-2.5 rounded-[var(--dt-radius-sm)] transition-colors cursor-pointer',
          'hover:bg-[var(--dt-surface-hover)] focus-visible:outline-none focus-visible:shadow-[var(--dt-focus-ring)]',
          compact ? 'min-h-[44px] px-2 justify-center' : 'w-full min-h-[48px] px-2.5 py-2',
        )}
      >
        <span
          aria-hidden="true"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--dt-accent-soft)] border border-[var(--dt-accent-border)] text-[12px] font-semibold text-[var(--dt-accent-text)]"
        >
          {initials}
        </span>

        {!compact && (
          <>
            <span className="min-w-0 flex-1 text-left">
              <span className="block text-[13px] font-medium text-[var(--dt-text-primary)] truncate leading-snug">
                {user.email}
              </span>
              <span className="block text-[11.5px] text-[var(--dt-text-muted)] leading-snug">
                Personal workspace
              </span>
            </span>
            <ChevronUp
              className={clsx(
                'h-4 w-4 text-[var(--dt-text-muted)] shrink-0 transition-transform duration-[var(--dt-transition-fast)]',
                open && 'rotate-180',
              )}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </>
        )}
      </button>
    </div>
  );
}


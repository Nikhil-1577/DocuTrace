import clsx from 'clsx';
import { FileText, LayoutDashboard, MessageSquareText } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { BrandMark } from '../components/ui';
import { UserMenu } from './UserMenu';

export const navItems = [
  {
    to: '/dashboard',
    label: 'Overview',
    icon: LayoutDashboard,
    badge: undefined,
  },
  {
    to: '/documents',
    label: 'Documents',
    icon: FileText,
    badge: undefined,
  },
  {
    to: '/chat',
    label: 'Chat',
    icon: MessageSquareText,
    badge: undefined,
  },
] as const;

export function SidebarNavLinks({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Primary navigation" className="flex flex-col gap-1">
      {navItems.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            onClick={onNavigate}
            className={({ isActive }) =>
              clsx(
                'flex items-center gap-3 min-h-[44px] px-3 rounded-[var(--dt-radius-sm)] text-[14px] transition-colors duration-[var(--dt-transition-fast)]',
                isActive
                  ? 'bg-[var(--dt-surface)] text-[var(--dt-text-primary)] font-medium border border-[var(--dt-border)] shadow-[var(--dt-shadow-xs)]'
                  : 'text-[var(--dt-text-secondary)] border border-transparent hover:bg-[var(--dt-surface-hover)] hover:text-[var(--dt-text-primary)]',
              )
            }
          >
            <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="flex-1 truncate">{item.label}</span>
            {item.badge && (
              <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-[var(--dt-radius-xs)] bg-[var(--dt-surface-subtle)] text-[var(--dt-text-muted)] border border-[var(--dt-border)]">
                {item.badge}
              </span>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}

export function AppSidebar() {
  return (
    <aside className="hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 lg:w-[var(--dt-sidebar-width)] bg-[var(--dt-surface-subtle)] border-r border-[var(--dt-border)] z-20">
      <div className="h-16 px-5 flex items-center border-b border-[var(--dt-border)]">
        <BrandMark size="sm" />
      </div>

      <div className="flex-1 flex flex-col justify-between p-3.5 overflow-y-auto">
        <div>
          <p className="px-3 mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--dt-text-muted)]">
            Workspace
          </p>
          <SidebarNavLinks />
        </div>

        <div className="mt-6 px-3 py-3 rounded-[var(--dt-radius-md)] bg-[var(--dt-surface)] border border-[var(--dt-border)]">
          <p className="text-[12px] font-medium text-[var(--dt-text-primary)]">
            Phase 5 Active
          </p>
          <p className="mt-1 text-[12px] leading-snug text-[var(--dt-text-muted)]">
            Streaming RAG chat with clickable page-level citations is live.
          </p>
        </div>
      </div>

      <div className="p-2.5 border-t border-[var(--dt-border)]">
        <UserMenu />
      </div>
    </aside>
  );
}


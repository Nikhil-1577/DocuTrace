import { Outlet } from 'react-router-dom';
import { AppSidebar } from './AppSidebar';
import { MobileNavigation } from './MobileNavigation';

export function AppLayout() {
  return (
    <div className="min-h-[100svh] bg-[var(--dt-bg)]">
      <AppSidebar />
      <MobileNavigation />

      <div className="lg:pl-[var(--dt-sidebar-width)] min-h-[100svh] flex flex-col">
        <main
          id="main-content"
          className="flex-1 w-full max-w-[1040px] mx-auto px-4 py-6 sm:px-6 sm:py-8 lg:px-10 lg:py-10"
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}


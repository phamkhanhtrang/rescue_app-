import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import SliderBar from "./SliderBar";
import Header from "./Header";
import SosAlertHost from "./SosAlertHost";
import { RefreshUnreadContext, useRefreshUnread, type UnreadKind } from "./unreadContext";

/**
 * Persistent frame for all admin routes. It stays mounted while the page inside
 * <Outlet /> changes, so navigation never rebuilds or refetches the sidebar/header.
 */
export function AdminShell({ fallback }: { fallback: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [revisions, setRevisions] = useState({ sos: 0, account: 0, zone: 0, article: 0 });
  const scrollContainer = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();

  const refreshUnread = useCallback((kind: UnreadKind) => {
    setRevisions((current) => ({ ...current, [kind]: current[kind] + 1 }));
  }, []);

  // The scroll container outlives each page, so start every new page at the top.
  useLayoutEffect(() => {
    scrollContainer.current?.scrollTo(0, 0);
    setSidebarOpen(false);
  }, [pathname]);

  return (
    <RefreshUnreadContext.Provider value={refreshUnread}>
      <div className="flex h-screen w-full bg-page overflow-hidden print:block print:h-auto print:overflow-visible print:bg-white">
        {/* Mobile overlay */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 bg-black/40 z-40 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        {/* Sidebar */}
        <div
          className={`print:hidden fixed lg:relative z-40 lg:z-auto h-full overflow-y-auto shrink-0 transition-transform duration-300 ease-in-out ${
            sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
          }`}
        >
          <SliderBar
            sosUnreadRevision={revisions.sos}
            accountUnreadRevision={revisions.account}
            zoneUnreadRevision={revisions.zone}
            articleRevision={revisions.article}
          />
        </div>

        {/* Main container */}
        <div ref={scrollContainer} className="flex-1 bg-page flex flex-col h-full overflow-y-auto min-w-0 print:block print:h-auto print:overflow-visible print:bg-white">
          <div className="contents print:hidden">
            <Header onOpenSidebar={() => setSidebarOpen(true)} />
          </div>
          <Suspense fallback={fallback}>
            <Outlet />
          </Suspense>
        </div>
      </div>
      <div className="print:hidden">
        <SosAlertHost />
      </div>
    </RefreshUnreadContext.Provider>
  );
}

/** Asks the shell to refresh a badge when a page bumps its revision (not on mount). */
function useUnreadRevision(kind: UnreadKind, revision?: number) {
  const refreshUnread = useRefreshUnread();
  const previous = useRef(revision);

  useEffect(() => {
    if (previous.current === revision) return;
    previous.current = revision;
    refreshUnread(kind);
  }, [kind, revision, refreshUnread]);
}

interface AdminLayoutProps {
  children: React.ReactNode;
  fullWidth?: boolean;
  accountUnreadRevision?: number;
  zoneUnreadRevision?: number;
}

/** Content area of a single page; the frame around it is AdminShell. */
export default function AdminLayout({ children, fullWidth = false, accountUnreadRevision, zoneUnreadRevision }: AdminLayoutProps) {
  useUnreadRevision("account", accountUnreadRevision);
  useUnreadRevision("zone", zoneUnreadRevision);

  return fullWidth ? (
    <main className="flex-1 flex flex-col h-full overflow-hidden min-w-0">
      {children}
    </main>
  ) : (
    <main className="flex-1 max-w-7xl w-full mx-auto px-4 md:px-8 py-6 space-y-6 print:max-w-none print:space-y-4 print:p-px">
      {children}
    </main>
  );
}

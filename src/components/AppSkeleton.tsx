import { Sidebar } from "./Sidebar";
import { rememberedTab } from "../utils/startupMemory";

const noop = () => {};
const ROWS = [0, 1, 2, 3, 4, 5];

/** The app's own frame while the account and data load: the real sidebar, with placeholder content. */
export function AppSkeleton() {
  return (
    <div role="status" aria-label="Loading your workspace" className="synapse-app app-skeleton h-[var(--app-viewport-height,100dvh)] overflow-hidden flex font-sans relative">
      <div inert className="contents">
        <Sidebar
          activeTab={rememberedTab()}
          setActiveTab={noop}
          onNewChat={noop}
          onToggleCollapse={noop}
          collapsed={false}
        />
      </div>
      <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full" aria-hidden="true">
        <div className="synapse-header">
          <span className="app-skeleton-bar app-skeleton-location" />
          <span className="app-skeleton-bar app-skeleton-search" />
          <span className="app-skeleton-bar app-skeleton-account" />
        </div>
        <div className="workspace-page w-full mx-auto">
          <span className="app-skeleton-bar app-skeleton-title" />
          <span className="app-skeleton-bar app-skeleton-subtitle" />
          <div className="app-skeleton-rows">
            {ROWS.map(row => <span key={row} className="app-skeleton-bar app-skeleton-row" />)}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PageLoading({ label = "Loading page…" }: { label?: string }) {
  return (
    <div className="workspace-loading-skeleton" role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
      <span className="app-skeleton-bar app-skeleton-title" />
      <span className="app-skeleton-bar app-skeleton-subtitle" />
      <div className="app-skeleton-rows">
        <span className="app-skeleton-bar app-skeleton-row" />
        <span className="app-skeleton-bar app-skeleton-row" />
        <span className="app-skeleton-bar app-skeleton-row" />
      </div>
    </div>
  );
}

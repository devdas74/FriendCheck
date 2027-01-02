import type { AppView } from "../types";
import { FEATURE_AVAILABILITY } from "../shared/featureAvailability";

interface HeaderProps {
  activeView: AppView;
  creatorSpaceEnabled: boolean;
  onNavigate: (view: AppView) => void;
  onStartCreate: () => void;
}

const NAV_ITEMS: Array<{
  id: Exclude<AppView, "play" | "dashboard">;
  label: string;
  mobileLabel: string;
  disabledReason?: string;
}> = [
  { id: "discover", label: "Discover", mobileLabel: "Discover" },
  { id: "create", label: "Create", mobileLabel: "Create" },
  { id: "library", label: "My Quizzes", mobileLabel: "Quizzes" },
  {
    id: "space",
    label: "Creator Space",
    mobileLabel: "Space",
  },
  { id: "leaderboard", label: "Leaderboard", mobileLabel: "Leaders" },
];

export function Header({
  activeView,
  creatorSpaceEnabled,
  onNavigate,
  onStartCreate,
}: HeaderProps) {
  const navItems = NAV_ITEMS.map((item) =>
    item.id === "space"
      ? {
          ...item,
          disabledReason: creatorSpaceEnabled
            ? undefined
            : FEATURE_AVAILABILITY.creatorSpace.reason,
        }
      : item,
  );
  const isNavItemActive = (id: string) =>
    activeView === id || (activeView === "dashboard" && id === "library");

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--color-hairline)] bg-[var(--color-paper)]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
        <button
          type="button"
          onClick={() => onNavigate("discover")}
          className="font-display cursor-pointer text-xl font-bold tracking-tight text-[var(--color-ink)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--color-cobalt)]"
        >
          FriendCheck
        </button>

        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {navItems.map((item) => {
            const isActive = isNavItemActive(item.id);
            return (
              <button
                key={item.id}
                type="button"
                disabled={Boolean(item.disabledReason)}
                title={item.disabledReason}
                aria-label={
                  item.disabledReason
                    ? `${item.label}. ${item.disabledReason}`
                    : item.label
                }
                onClick={() => {
                  if (!item.disabledReason) onNavigate(item.id);
                }}
                className={`relative py-1 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--color-cobalt)] ${
                  item.disabledReason
                    ? "cursor-not-allowed text-[var(--color-muted)] opacity-60"
                    : isActive
                      ? "cursor-pointer text-[var(--color-ink)]"
                      : "cursor-pointer text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                }`}
              >
                {item.label}
                {item.disabledReason && (
                  <span className="ml-1 text-[10px] font-normal">Paused</span>
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[15px] h-[2px] bg-[var(--color-cobalt)]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onStartCreate}
            className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-4 py-2 text-sm font-medium text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-cobalt)]"
          >
            New Quiz
          </button>
        </div>
      </div>

      <nav
        aria-label="Mobile navigation"
        className="flex md:hidden items-center justify-between gap-2 overflow-x-auto border-t border-[var(--color-hairline)] px-4 py-2 text-[13px] font-medium"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = isNavItemActive(item.id);
          return (
            <button
              key={item.id}
              type="button"
              disabled={Boolean(item.disabledReason)}
              title={item.disabledReason}
              aria-label={
                item.disabledReason
                  ? `${item.mobileLabel}. ${item.disabledReason}`
                  : item.mobileLabel
              }
              onClick={() => {
                if (!item.disabledReason) onNavigate(item.id);
              }}
              className={`py-0.5 transition-colors whitespace-nowrap shrink-0 ${
                item.disabledReason
                  ? "cursor-not-allowed text-[var(--color-muted)] opacity-60"
                  : isActive
                    ? "cursor-pointer text-[var(--color-cobalt)] underline underline-offset-4 decoration-2"
                    : "cursor-pointer text-[var(--color-muted)]"
              }`}
            >
              {item.mobileLabel}
              {item.disabledReason && (
                <span className="ml-1 text-[10px]">Paused</span>
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}

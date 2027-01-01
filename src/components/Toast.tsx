import { Check } from "lucide-react";

interface ToastProps {
  message: string | null;
}

export function Toast({ message }: ToastProps) {
  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="animate-rise fixed inset-x-4 top-[calc(env(safe-area-inset-top)+5rem)] z-50 flex items-center gap-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-ink)] px-4 py-2.5 text-sm font-medium text-[var(--color-paper)] shadow-sm sm:inset-x-auto sm:top-auto sm:bottom-5 sm:right-5 sm:max-w-sm"
    >
      <Check
        className="h-4 w-4 text-[var(--color-success-accent)]"
        aria-hidden="true"
      />
      <span>{message}</span>
    </div>
  );
}

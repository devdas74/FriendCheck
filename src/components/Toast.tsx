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
      className="animate-rise fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-ink)] px-4 py-2.5 text-sm font-medium text-[var(--color-paper)] shadow-sm"
    >
      <Check
        className="h-4 w-4 text-[var(--color-success-accent)]"
        aria-hidden="true"
      />
      <span>{message}</span>
    </div>
  );
}

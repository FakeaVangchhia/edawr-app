/**
 * The toast queue's one rule worth testing on its own.
 *
 * A toast that carries a `key` replaces a visible toast with the same key, in
 * its place, instead of stacking under it — sonner's `id` option, which the
 * storefront uses. It exists for the session-ended notice: the API layer says
 * "You have been signed out." the moment a 401 ends a session, and a screen
 * that knows *why* (checkout: "Sign in to place your order") replaces that line
 * rather than showing a second one beneath it.
 *
 * Pure and outside `components/ui/toast.tsx` so it can be tested without
 * rendering React Native.
 */

export interface QueuedToast {
  id: number;
  key?: string;
}

export function enqueue<T extends QueuedToast>(queue: readonly T[], record: T, max: number): T[] {
  if (record.key !== undefined) {
    const at = queue.findIndex((entry) => entry.key === record.key);
    if (at !== -1) {
      const next = [...queue];
      next[at] = record;
      return next;
    }
  }
  // Older toasts are dropped rather than stacked past `max`.
  return [...queue, record].slice(-max);
}

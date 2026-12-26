const logged = new WeakSet<Error>();

/**
 * Logs a failure the first time it's seen, so an upstream failure logged where
 * it happened isn't logged again by whoever catches it. TanStack Start turns a
 * loader's error into a 500 without logging it, and the Worker stores no
 * invocation logs, so an upstream failure that skips this leaves no trace.
 */
export function logFailure(label: string, error: unknown) {
  if (error instanceof Error) {
    if (logged.has(error)) return;
    logged.add(error);
  }
  console.error(label, error);
}

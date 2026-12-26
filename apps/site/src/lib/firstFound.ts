/**
 * What `preferred` finds, or else what `fallback` does; undefined when neither
 * finds anything. The fallback only runs once the preferred lookup comes up
 * empty, fails, or has taken `patience` ms, and never wins over a slow
 * preferred find. A failure is thrown only when nothing was found.
 */
export async function firstFound<T>(
  preferred: () => Promise<T | undefined>,
  fallback: () => Promise<T | undefined>,
  patience: number,
): Promise<T | undefined> {
  let second: Promise<T | undefined> | undefined;
  const startSecond = () => {
    second ??= fallback();
    // It may fail while nobody is waiting for it yet, or ever.
    second.catch(() => {});

    return second;
  };

  const first = preferred();
  const timer = setTimeout(startSecond, patience);
  const found = await first.catch(() => undefined);
  clearTimeout(timer);
  if (found !== undefined) return found;

  // Awaiting `first` again rethrows its failure.
  return (await startSecond()) ?? (await first);
}

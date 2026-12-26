/**
 * Bound one attempt, including reading the response body. A timeout must
 * cancel the fetch without aborting the component's whole polling session.
 */
export async function withDeadline<T>(read: (signal: AbortSignal) => Promise<T>, owner?: AbortSignal): Promise<T> {
  const attempt = new AbortController();
  const cancel = () => attempt.abort();
  if (owner?.aborted) cancel();
  else owner?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 10_000);
  try {
    return await read(attempt.signal);
  } finally {
    clearTimeout(timer);
    owner?.removeEventListener('abort', cancel);
  }
}

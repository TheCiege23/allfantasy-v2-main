/**
 * What to tell somebody when a chat read fails.
 *
 * The browser's own words for a request that ran out of time are "signal timed out", and the DMs tab
 * printed them (owner report 2026-12-24). A timeout and a dropped connection get a sentence; anything
 * the server said is already written for the reader and is kept.
 */
export function readFailureText(e: unknown, fallback: string): string {
  const name = (e as { name?: unknown } | null)?.name
  if (name === 'TimeoutError' || name === 'AbortError') return 'It took too long to load. Try again.'
  // What `fetch` throws when it never reached the server.
  if (name === 'TypeError') return 'Check your connection and try again.'
  return e instanceof Error && e.message ? e.message : fallback
}

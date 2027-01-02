import { ACQUISITION } from "@/lib/analytics/eventNames"

type FrontDoorEvent =
  | { event: typeof ACQUISITION.PLAYER_SEARCHED; meta: { page: string; result: "answered" | "no_match" | "failed"; sport?: string } }
  | { event: typeof ACQUISITION.STORE_BADGE_TAPPED; meta: { page: string; store: "app_store" | "google_play" } }
  | { event: typeof ACQUISITION.LANDING_SCROLLED; meta: { page: string; depth: number } }

/**
 * Tells the server what a visitor just did on a front page. `keepalive` lets it finish when the tap itself
 * leaves the page. It can never break or slow that tap: whatever goes wrong is swallowed here.
 */
export function sendFrontDoorEvent({ event, meta }: FrontDoorEvent): void {
  try {
    void Promise.resolve(
      fetch("/api/analytics/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event, path: window.location.pathname, meta }),
        keepalive: true,
      }),
    ).catch(() => {})
  } catch {
    // Nothing to do: counting is never worth an error on screen.
  }
}

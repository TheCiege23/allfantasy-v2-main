// Budgets limit rendering, not the lifetime of an already running database read.
// Only pass static phase names. Never log user, league or request data.
export const HOME_SHELL_MS = 15_000
export const HOME_CARD_MS = 30_000
export const HOME_LANDING_MS = 2_000

export class HomeReadTimeout extends Error {}

export function homeRead<T>(phase: string, pending: Promise<T>, deadline: number | null): Promise<T> {
  if (deadline === null) return pending
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      console.warn('[core-home-timeout]', phase)
      reject(new HomeReadTimeout(phase))
    }, Math.max(0, deadline - Date.now()))
    ;(timer as { unref?: () => void }).unref?.()
    // Observe late failures too. A timeout never retries a read or starts another copy.
    pending.then(
      value => { clearTimeout(timer); resolve(value) },
      error => { clearTimeout(timer); reject(error) },
    )
  })
}

export function onHomeTimeout(error: unknown): null {
  if (error instanceof HomeReadTimeout) return null
  throw error
}

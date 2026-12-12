/**
 * PostHog starts AFTER the page has loaded (2026-12-11), so it does not compete with the page for the
 * phone's CPU and network while the visitor is waiting for it to appear.
 *
 * 🛑 BUT posthog-js DROPS EVERY CALL MADE BEFORE `init` — `capture`, `identify` and the rest return
 * with an "uninitialized" warning and the event is gone. Deferring `init` without the hold below would
 * silently lose the sign-in `identify`, any event a component sends on mount, and boundary errors in
 * the first seconds. So until PostHog has loaded, those calls are held on the instance and replayed,
 * in order, the moment it has.
 *
 * The cost accepted with this (the owner's call): a visitor who leaves before the page finishes
 * loading is not counted, and a session replay starts a few seconds into the visit.
 */
import type { PostHog } from 'posthog-js'

/** The calls the app makes on the shared instance. All live on PostHog's prototype. */
export const HELD_METHODS = [
  'capture',
  'captureException',
  'identify',
  'register',
  'setPersonProperties',
  'reset',
] as const

/** A page that is never left still must not grow without bound while PostHog never loads. */
export const MAX_HELD_CALLS = 200

type Held = { name: (typeof HELD_METHODS)[number]; args: unknown[] }

export type CallHold = {
  /** Put the real methods back. Call before anything else in PostHog's `loaded` callback. */
  restore: () => void
  /** Send the held calls, in the order they were made. */
  replay: () => void
  /** How many calls are waiting (for tests and debugging). */
  size: () => number
}

const HOLDS = new WeakMap<object, CallHold>()

/**
 * Hold calls on `client` until `restore()`. Holding the same client twice returns the first hold,
 * so a React Strict Mode double effect cannot stack a second layer that would capture the first
 * layer's stand-ins as the "originals".
 */
export function holdCallsUntilLoaded(client: PostHog): CallHold {
  const existing = HOLDS.get(client)
  if (existing) return existing

  const target = client as unknown as Record<string, unknown>
  const queue: Held[] = []
  const saved = new Map<string, PropertyDescriptor | undefined>()
  for (const name of HELD_METHODS) {
    saved.set(name, Object.getOwnPropertyDescriptor(target, name))
    Object.defineProperty(target, name, {
      configurable: true,
      writable: true,
      value: (...args: unknown[]) => {
        if (queue.length < MAX_HELD_CALLS) queue.push({ name, args })
      },
    })
  }

  let restored = false
  const hold: CallHold = {
    restore() {
      if (restored) return
      restored = true
      for (const name of HELD_METHODS) {
        const descriptor = saved.get(name)
        if (descriptor) Object.defineProperty(target, name, descriptor)
        else delete target[name]
      }
      HOLDS.delete(client)
    },
    replay() {
      for (const { name, args } of queue.splice(0)) {
        const method = target[name]
        if (typeof method !== 'function') continue
        try {
          method.apply(client, args)
        } catch {
          // Analytics must never break the page.
        }
      }
    },
    size: () => queue.length,
  }
  HOLDS.set(client, hold)
  return hold
}

/**
 * Run `start` once the page has finished loading and the browser is idle (at most `idleTimeoutMs`
 * after load). Returns a cancel function for effect cleanup.
 */
export function afterPageLoad(start: () => void, win: Window = window, idleTimeoutMs = 3000): () => void {
  let cancelled = false
  let idleId: number | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const run = () => {
    if (!cancelled) start()
  }
  const onLoad = () => {
    if (cancelled) return
    if (typeof win.requestIdleCallback === 'function') {
      idleId = win.requestIdleCallback(run, { timeout: idleTimeoutMs })
    } else {
      timer = setTimeout(run, 1)
    }
  }
  if (win.document.readyState === 'complete') onLoad()
  else win.addEventListener('load', onLoad, { once: true })
  return () => {
    cancelled = true
    win.removeEventListener('load', onLoad)
    if (idleId !== null && typeof win.cancelIdleCallback === 'function') win.cancelIdleCallback(idleId)
    if (timer !== null) clearTimeout(timer)
  }
}

'use client'

import { useEffect, useId, useState } from 'react'

/**
 * An element id that cannot cause a hydration mismatch. Use it in place of `useId()` everywhere
 * in this app (`__tests__/hydration-safe-id.test.tsx` fails on a direct `useId()` call).
 *
 * The first render returns `fallback`, `undefined` unless you pass one, on the server and on the
 * client alike. Once mounted it returns a unique `useId()` value. Pass a fallback only when the
 * attribute must exist on first paint, such as a radio group's `name`.
 *
 * 🛑 WHY NOT PLAIN `useId()`: IN THIS APP IT DOES NOT ALWAYS MATCH THE SERVER (measured
 * 2026-11-28). React marks a child that sits at an array position as "forked" and folds that
 * position into every `useId()` below it. When the child is a client component whose JS chunk has
 * not loaded yet, it suspends, and React's replay resets the fiber's flags with a mask that drops
 * the forked flag (`resetWorkInProgress`, react-dom 19.3). The fork bits are lost, so every id
 * underneath differs from the server's. Next.js's own route wrappers and our pages put client
 * components at such positions (/drafts/[draftId] renders `<Suspense/>` then `<DraftBoard/>`), and
 * whether the chunk is ready depends on load timing. It surfaced as the draft room's intermittent
 * "attributes of the server rendered HTML didn't match" on PlayerPanel's `id` / `aria-controls`.
 *
 * In production React does not patch a mismatched attribute: the DOM keeps the server's id while
 * React holds the client's. Any id written on a later render (`aria-activedescendant`, a list
 * item that mounts later) then points at an id the DOM does not have.
 */
export function useHydrationSafeId(): string | undefined
export function useHydrationSafeId(fallback: string): string
export function useHydrationSafeId(fallback?: string): string | undefined {
  const reactId = useId()
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    setMounted(true)
  }, [])
  return mounted ? reactId : fallback
}

/** `${base}-${suffix}`, or `undefined` while `base` is (the first render). */
export function idPart(base: string | undefined, suffix: string): string | undefined {
  return base ? `${base}-${suffix}` : undefined
}

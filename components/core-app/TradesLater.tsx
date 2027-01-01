'use client'

import { Suspense, use, useEffect, useState, useTransition, type ReactNode } from 'react'

/**
 * A list with trades in it, on a page that no longer waits for them (2026-12-31).
 *
 * Checking a league's trades asks the league's platform and can take 3 to 12 seconds. The league page used
 * to wait for that before showing anything. Now it sends the page first and this list second:
 *
 *   `known`    what the page already has (waivers and roster moves), with nothing said about trades
 *   `checked`  the full list, once the trades have been checked. Left out by a page that has nothing to
 *              wait for (the demo, a fixture), which then shows `known` as it is.
 *
 * `children` gets the list to draw and `checking`, which is true for as long as that list may be missing a
 * trade. Say so on screen whenever it is true: an unchecked list must never read as "no trades".
 *
 * ⚠ A REFRESH MUST NOT WAIT HERE EITHER. Handing a new promise straight to `use()` inside a list that is
 * already on screen makes React hold the WHOLE page back until it settles, so changing the week would still
 * take as long as the trades. The last checked list stays up instead, marked as checking, and the new one
 * replaces it when it lands.
 */
export function TradesLater<T>({ leagueId, known, checked, children }: {
  leagueId: string
  known: T
  checked?: Promise<T>
  children: (list: T, checking: boolean) => ReactNode
}) {
  if (!checked) return <>{children(known, false)}</>
  return (
    /* Keyed, so one league's trades can never stay up under another league's name. */
    <Suspense key={leagueId} fallback={children(known, true)}>
      <CheckedList checked={checked}>{children}</CheckedList>
    </Suspense>
  )
}

function CheckedList<T>({ checked, children }: { checked: Promise<T>; children: (list: T, checking: boolean) => ReactNode }) {
  const [shown, setShown] = useState(checked)
  const [, startSwap] = useTransition()
  useEffect(() => {
    if (shown !== checked) startSwap(() => setShown(checked))
  }, [checked, shown])
  return <>{children(use(shown), shown !== checked)}</>
}

import type { ReactNode } from 'react'

/**
 * The space around the settings hub on a league's Settings and Commissioner tabs.
 *
 * It must not scroll or clip (no `overflow-*`, no `h-full`): the league page around it is what scrolls, and a box
 * that scrolls here would hold an editor's Save bar at the end of the editor instead of the bottom of the screen.
 */
export function HubTabFrame({ children }: { children: ReactNode }) {
  return <div className="min-w-0 px-3 py-4 sm:px-5">{children}</div>
}

import type { SwipeTargetNode } from '@/lib/core-app/leagueSwipe'

/**
 * A DOM element as the swipe start guard reads it (`swipeStartBlocked` in lib/core-app/leagueSwipe.ts),
 * walking up to — but not including — `stop`. Shared by the league swipe on the screen and the close
 * swipe on the phone league list, so both leave the same things alone: form controls, opt-outs, and
 * anything that scrolls sideways itself.
 */
export function swipeTargetNode(el: Element | null, stop: Element | null): SwipeTargetNode | null {
  if (!el || el === stop) return null
  return {
    tagName: el.tagName,
    isContentEditable: (el as HTMLElement).isContentEditable,
    getAttribute: (name) => el.getAttribute(name),
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    get overflowX() {
      return window.getComputedStyle(el).overflowX
    },
    get parentElement() {
      return swipeTargetNode(el.parentElement, stop)
    },
  }
}

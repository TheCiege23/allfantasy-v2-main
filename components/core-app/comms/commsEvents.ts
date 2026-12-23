import { startDmHref, type ChatDeepLink } from '@/lib/chat-notifications/conversationLink'

/**
 * Event names for opening the communications drawer (23a/23b) and the support
 * modal (25b) from anywhere.
 *
 * ⚠ THEY LIVE IN THEIR OWN MODULE BECAUSE THE CALLERS ARE SERVER COMPONENTS.
 * `CommsDock` is `'use client'`, and `Dashboard34` — the /core home — is not.
 * A server component importing a value from a client module drags the whole
 * client bundle in behind it, which is how a launcher ends up shipping a chat
 * panel to a page that never opens one. Plain string constants in a plain
 * module cost nothing and can be imported from either side.
 *
 * Same reasoning as `lib/core-app/weekBoardRules.ts`: anything both sides need
 * is a plain value in a plain file.
 */

/**
 * Opens the drawer. `detail.tab` optionally selects which of the four tabs
 * ('league' | 'chimmy' | 'huddle' | 'dms') it lands on, and `detail.prefill`
 * optionally seeds the composer with a question.
 *
 * `prefill` seeds the box; it does NOT send. A screen that opens a chat and
 * fires a question off on the user's behalf has spent their request allowance
 * on something they never typed and cannot take back — so the question lands
 * in the input, and the user presses send.
 */
export const COMMS_OPEN_EVENT = 'af-comms-open'

/** The shape `COMMS_OPEN_EVENT` carries, so both sides agree on it. */
export type CommsOpenDetail = {
  /** Explicitly reviewed public draft, scoped to one league. It never sends automatically. */
  leagueDraft?: import('@/lib/core-app/commissionerWeeklyPlan').ReviewedLeagueDraft
  /** 'music' opens the app-wide music controls — the draft room's "Play music" button sends it. */
  tab?: 'league' | 'chimmy' | 'huddle' | 'dms' | 'music'
  prefill?: string
  /**
   * Scope the drawer to this league, even when the user picked another one by hand earlier.
   * The league-first chat bar sends it: the bar names one league, so the chat it opens must be
   * that league's and not whichever the drawer was last left on.
   */
  leagueId?: string
  /**
   * Start (or reopen) a direct message with this person: the drawer lands on the DMs tab and runs the
   * same start the people picker does (`/api/shared/chat/dm/start`), which finds an existing thread
   * rather than making a second one. Nothing is sent.
   */
  dmWith?: { username: string }
  /**
   * Open this DM or huddle: what a tapped "new message" alert asks for
   * (lib/chat-notifications/conversationLink.ts). The drawer lands on `tab` and opens the
   * conversation once its list has loaded; if the id is a huddle and `tab` said DMs (or the other
   * way round) it moves to the right tab itself. An id the reader is not in opens the list.
   */
  threadId?: string
}

/**
 * Set on <html> while a `CommsDock` is mounted, so a "Message" button knows the drawer is there to
 * receive `COMMS_OPEN_EVENT`. Without one the button goes to /core, which opens the drawer itself.
 */
export const COMMS_DOCK_ATTR = 'data-af-comms-dock'

let mountedDocks = 0

/**
 * Marks one `CommsDock` as mounted and returns its unmount. Counted, not a plain set/remove: two
 * docks can be mounted at once (a /core screen change mounts the next shell before the old one
 * goes), and the first to unmount used to strip the attribute while the second was still on
 * screen. The support crest hides on this attribute, so that left two floating buttons again.
 */
export function markCommsDockMounted(): () => void {
  mountedDocks += 1
  document.documentElement.setAttribute(COMMS_DOCK_ATTR, '')
  let released = false
  return () => {
    if (released) return
    released = true
    mountedDocks = Math.max(0, mountedDocks - 1)
    if (mountedDocks === 0) document.documentElement.removeAttribute(COMMS_DOCK_ATTR)
  }
}

/** What a chat link asks the drawer to open. */
export function openDetailFor(link: ChatDeepLink): CommsOpenDetail {
  return {
    tab: link.tab,
    ...(link.threadId ? { threadId: link.threadId } : {}),
    ...(link.leagueId ? { leagueId: link.leagueId } : {}),
    // A conversation named by id wins: it is the exact one, and starting another would race it.
    ...(link.username && !link.threadId ? { dmWith: { username: link.username } } : {}),
  }
}

/** "Message @username": the chat drawer when this page has one, else /core with the drawer open on them. */
export function openDirectMessage(username: string): void {
  const u = username.trim().replace(/^@+/, '')
  if (!u || typeof window === 'undefined') return
  if (document.documentElement.hasAttribute(COMMS_DOCK_ATTR)) {
    window.dispatchEvent(new CustomEvent<CommsOpenDetail>(COMMS_OPEN_EVENT, { detail: { tab: 'dms', dmWith: { username: u } } }))
  } else {
    window.location.assign(startDmHref(u))
  }
}

/** Opens the support modal. */
export const SUPPORT_OPEN_EVENT = 'af-support-open'

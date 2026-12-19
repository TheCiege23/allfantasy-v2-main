'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { MessageSquare } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { messagesFor } from '@/lib/i18n/messages'
import { coreWidgetsMessages } from '@/lib/core-app/messages/coreWidgets'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import dynamic from 'next/dynamic'
import type { CommsLeague, CommsTab } from './CommsDrawer'
import '@/components/core-app/af-comms.css'
const CommsDrawer = dynamic(() => import('./CommsDrawer'), {
  ssr: false,
  loading: () => <div className="af-cm-loading" role="status">Opening chat…</div>,
})
const SupportModal = dynamic(() => import('@/components/core-app/support/SupportModal'), { ssr: false })
import { useDraggableLauncher } from './useDraggableLauncher'
import { useChatBadge } from './useChatBadge'
import { useCommsTabCounts } from './useCommsTabCounts'
import { markCommsDockMounted, COMMS_OPEN_EVENT, SUPPORT_OPEN_EVENT, type CommsOpenDetail } from './commsEvents'
import { readCommsUi, writeCommsUi } from './commsUiMemory'
import type { CoreSurfaceKey } from '@/lib/core-app/coreSurface'
import type { ChimmyPlanAllowanceView } from '@/lib/chimmy/planAllowanceView'

/**
 * Mounts the communications drawer (23a/23b) and the support modal (25b) once,
 * in the shell, so every /core screen inherits both.
 *
 * ⚠ MOUNTED IN THE SHELL, NOT PER SCREEN. The drawer's whole product argument is
 * "never a page you navigate to and lose your place" — a per-screen mount would
 * unmount it on navigation, which is the failure it exists to avoid. Same reason
 * the read-only chip and the geo notice live in the shell.
 * 🛑 THE SHELL ITSELF IS STILL REPLACED on a /core screen change — Next keys the
 * `[[...screen]]` page that renders it on the screen param — so where the user was is
 * restored from commsUiMemory.ts.
 *
 * ⚠ DOCKED IS CHOSEN BY THE PAGE, NOT BY THE VIEWPORT ALONE. 23b docks beside a
 * roster or matchup — screens where you are reading one league and asking about
 * it — and overlays everywhere else, because a cross-league dashboard has no
 * "place" to lose. `dockable` carries that decision from the route.
 *
 * ⚠ NOTHING SPENDS ON MOUNT. Opening the drawer costs nothing; the first request
 * is the user's. Same standing constraint as ChimmyFab, and for the same reason:
 * a panel that generated an opening line would bill every page view.
 */

export type CommsDockProps = {
  leagues: CommsLeague[]
  /** The league the current page is about — drives 23b's auto-scoping. */
  pageLeagueId: string | null
  /** Tokens per Chimmy answer, from the real pricing matrix. Null = not charged. */
  chimmyTokenCost: number | null
  /** Included Chimmy answers left today when the plan includes Chimmy (lib/chimmy/planAllowance.ts). */
  chimmyPlanAllowance?: ChimmyPlanAllowanceView | null
  /** Ids+counts the /core home is showing — see lib/core-app/homeSignals.ts. */
  homeSignals?: string | null
  /** Current Core workflow. Sent as a validated key, never as free-form prompt text. */
  pageSurface?: CoreSurfaceKey | null
  /** True on league-scoped screens, where docking beside the content pays off. */
  dockable?: boolean
  /** Prefills the support form's reply address. */
  supportEmail?: string | null
  /**
   * Unread count for the launcher badge. Carried over from the /core home's old
   * floating bubble, which this launcher replaced — dropping it would have been
   * a silent feature loss. Omitted or zero renders no badge, per the standing
   * rule that a badge with nothing behind it is an invented notification.
   */
  unread?: number
  /**
   * Messages that NAME you. Badged differently from ordinary unread on purpose:
   * a mention needs a reply, and collapsing the two is how a badge becomes noise
   * that people clear without reading.
   */
  mentions?: number
}

/*
 * Re-exported for existing importers. The definitions moved to `commsEvents.ts`
 * so SERVER components can reach them without pulling this client module —
 * see that file's header.
 */
export { COMMS_OPEN_EVENT, SUPPORT_OPEN_EVENT }

/** The launcher badge's count: exact up to 99, then "99+". */
export function badgeCount(n: number): string {
  return n > 99 ? '99+' : String(n)
}

export function CommsDock({
  leagues,
  pageLeagueId,
  chimmyTokenCost,
  chimmyPlanAllowance = null,
  homeSignals = null,
  pageSurface = null,
  dockable = false,
  supportEmail = null,
  unread = 0,
  mentions = 0,
}: CommsDockProps) {
  const { language } = useOptionalLanguage()
  const m = messagesFor(coreWidgetsMessages, language)
  const { data: session } = useSession()
  /*
   * 🛑 THE DRAWER IS KEYED ON WHO IS SIGNED IN, AND next-auth BRIEFLY SAYS "NOBODY". Its client
   * re-checks the session every time the tab becomes visible again (switching windows, taking a
   * screenshot), and ANY failure of that request (a blip, a 5xx, a slow response) resolves to
   * `null` until the next check. Keyed on the live value, the drawer went `me` → `anonymous` → `me`
   * and was rebuilt twice: the tab jumped back to Chimmy, the league scope cleared and a half-typed
   * message vanished (owner report 2026-09-25: "the whole page resets when I try to type
   * sometimes"; reproduced in Chromium by blipping the session).
   *
   * So the drawer keeps the last person it saw. It changes only when a DIFFERENT person signs in,
   * which is the one case the key exists for: one account's chat must never survive into another's.
   * A real sign-out leaves the page, so holding the last id through a blip costs nothing.
   */
  const lastUserId = useRef<string | undefined>(undefined)
  const liveUserId = session?.user?.id
  if (liveUserId) lastUserId.current = liveUserId
  const userId = liveUserId ?? lastUserId.current
  const [open, setOpen] = useState(false)
  const [hasOpened, setHasOpened] = useState(false)
  useEffect(() => { if (open) setHasOpened(true) }, [open])
  const [tab, setTab] = useState<CommsTab>('chimmy')
  const [prefill, setPrefill] = useState<string | null>(null)
  const [leagueDraft, setLeagueDraft] = useState<CommsOpenDetail['leagueDraft']>(undefined)
  const [openRequest, setOpenRequest] = useState<{
    seq: number
    tab: CommsTab | null
    leagueId: string | null
    dmWith: string | null
  } | null>(null)
  const [supportOpen, setSupportOpen] = useState(false)
  const [wide, setWide] = useState(false)

  /*
   * Docked needs room. Below 1200px the page has none to give up, so the same
   * component falls back to overlay — see the media query in af-comms.css, which
   * has to agree with this breakpoint.
   */
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1200px)')
    const sync = () => setWide(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    const openComms = (e: Event) => {
      const detail = (e as CustomEvent<CommsOpenDetail>).detail
      if (detail?.tab) setTab(detail.tab)
      /*
       * Seeds the composer. Held in state rather than passed straight down so a
       * second open with no prefill clears the first one's question instead of
       * leaving a stale sentence in the box.
       */
      setPrefill(detail?.prefill ?? null)
      setLeagueDraft(detail?.tab === 'league' && detail.leagueId === detail.leagueDraft?.leagueId ? detail.leagueDraft : undefined)
      setOpenRequest((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        tab: detail?.tab ?? null,
        leagueId: detail?.leagueId ?? null,
        dmWith: detail?.dmWith?.username?.trim() || null,
      }))
      setOpen(true)
    }
    const openSupport = () => setSupportOpen(true)
    // Tells a "Message" button the drawer is here to receive the event (commsEvents.openDirectMessage).
    const releaseDock = markCommsDockMounted()
    window.addEventListener(COMMS_OPEN_EVENT, openComms)
    window.addEventListener(SUPPORT_OPEN_EVENT, openSupport)
    return () => {
      releaseDock()
      window.removeEventListener(COMMS_OPEN_EVENT, openComms)
      window.removeEventListener(SUPPORT_OPEN_EVENT, openSupport)
    }
  }, [])

  const mode = dockable && wide ? 'docked' : 'overlay'

  /*
   * The shell reflows for a docked panel rather than letting it cover content.
   * Set on the shell element because that is what owns the page's width — the
   * drawer cannot push a parent it is a child of.
   */
  useEffect(() => {
    const shell = document.querySelector('.af-shell')
    if (!shell) return
    if (open && mode === 'docked') shell.setAttribute('data-comms-docked', 'true')
    else shell.removeAttribute('data-comms-docked')
    return () => shell.removeAttribute('data-comms-docked')
  }, [open, mode])

  const close = useCallback(() => setOpen(false), [])

  /*
   * An open chat stays open across a /core navigation: a screen change mounts a new shell and with
   * it a new copy of this component (see commsUiMemory.ts), so the open state is restored
   * after mount — in an effect, never in the first render, so the server's closed render hydrates.
   */
  const restoredOpenFor = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!userId || restoredOpenFor.current === userId) return
    restoredOpenFor.current = userId
    if (readCommsUi(userId)?.open) setOpen(true)
  }, [userId])
  useEffect(() => {
    if (!userId || restoredOpenFor.current !== userId) return
    writeCommsUi(userId, { open })
  }, [userId, open])

  /*
   * The bubble can be dragged anywhere along either edge and remembers where, per
   * device class — see useDraggableLauncher. It is still UNMOUNTED while the
   * drawer is open, which is what guarantees it never sits on top of the
   * composer: there is nothing to cover it with.
   */
  const launchRef = useRef<HTMLButtonElement | null>(null)
  /*
   * 🛑 THE BUBBLE DOES NOT DODGE WHAT SCROLLS UNDER IT (owner, 2026-12-19: "When I scrolled down … it didn't
   * stay in the bottom corner. When I returned to the app, it moved and sometimes disappeared."). A
   * `useLauncherClearance` hook (2026-12-17) re-measured on EVERY scroll and nudged the bubble above whatever
   * link was passing beneath it, so a fixed corner button jumped up and down as the page moved. It was
   * removed rather than tuned: anything that moves a fixed control in response to scrolling is the bug. The
   * page's bottom padding (`--af-fab-*`) is what keeps the last card clear of it.
   */
  const launcher = useDraggableLauncher(launchRef, !open)
  const scrollHidden = useHideOnScrollDown(!open)
  /* The server's count, kept current between page loads — see useChatBadge. */
  const badge = useChatBadge(unread, mentions, open)
  /* The open drawer's per-tab counts, re-read on every tab switch — see useCommsTabCounts. */
  const [drawerTab, setDrawerTab] = useState<CommsTab | null>(null)
  const tabCounts = useCommsTabCounts(open, drawerTab)

  return (
    <>
      {!open ? (
        <button
          ref={launchRef}
          type="button"
          className="af-cm-launch"
          style={launcher.style}
          data-dragging={launcher.dragging || undefined}
          data-moved={launcher.moved || undefined}
          data-scroll-hidden={scrollHidden || undefined}
          {...launcher.handlers}
          onClick={() => {
            /* The click a browser fires at the end of a drag is not a tap. */
            if (launcher.consumeDragClick()) return
            setOpen(true)
          }}
          title={m.commsDockTitle}
          aria-label={
            badge.mentions > 0
              ? m.commsDockMentions(badge.mentions, badge.unread)
              : badge.unread > 0
                ? m.commsDockUnread(badge.unread)
                : coreUiCopy('Open communications', language)
          }
        >
          {/*
            Founder direction, verbatim: "the chat is supposed to be a bubble".
            A round icon bubble — the accessible name lives on aria-label, and
            the unread count stays visible as the badge it always was.
          */}
          <MessageSquare className="af-cm-launch-icon" size={22} aria-hidden />
          {/*
            One badge, two voices. A mention turns it accent-coloured and marks
            it with an @; ordinary unread stays quiet. Two separate badges on one
            small bubble would be unreadable, and the louder state is the one
            worth the pixels.
          */}
          {badge.unread > 0 || badge.mentions > 0 ? (
            <span className="af-cm-launchdot" data-kind={badge.mentions > 0 ? 'mention' : 'unread'}>
              {/* Capped: a four-digit count overflows a 56px bubble and says nothing 99+ does not. */}
              {badge.mentions > 0 ? `@${badgeCount(badge.mentions)}` : badgeCount(badge.unread)}
            </span>
          ) : null}
        </button>
      ) : null}

      {(open || hasOpened) && <CommsDrawer
        key={userId ?? 'anonymous'}
        userId={userId}
        rememberPlace
        mode={mode}
        open={open}
        onClose={close}
        leagues={leagues}
        pageLeagueId={pageLeagueId}
        chimmyTokenCost={chimmyTokenCost}
        chimmyPlanAllowance={chimmyPlanAllowance}
        homeSignals={homeSignals}
        pageSurface={pageSurface}
        initialTab={tab}
        initialDraft={prefill}
        leagueDraft={leagueDraft}
        openRequest={openRequest}
        tabCounts={tabCounts}
        onTabChange={setDrawerTab}
      />}

      {supportOpen && <SupportModal
        open={supportOpen}
        onClose={() => setSupportOpen(false)}
        defaultEmail={supportEmail}
        leagues={leagues.map((l) => ({ id: l.id, name: l.name }))}
        pageLeagueId={pageLeagueId}
      />}
    </>
  )
}

export default CommsDock

/**
 * The bubble steps aside while the reader scrolls DOWN, and comes back on any scroll up (2026-11-06
 * phone pass). Live at 375px it sat over the roster-value text on My team and the win probability on
 * Matchup, and a fixed 56px circle over a phone's content is in the way exactly while reading. Only
 * the phone stylesheet acts on the attribute; on a wide screen it is inert.
 *
 * ⚠ CHEAP BY CONSTRUCTION: one passive listener, at most one read per frame, and a state change only
 * when the direction flips (React drops an identical value). Near the top or the bottom it always
 * shows: at the top nothing is under it yet, and the last card already clears it. Returning to the app
 * always shows it, whatever the last scroll was.
 */
export function useHideOnScrollDown(enabled: boolean): boolean {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      setHidden(false)
      return
    }
    let last = window.scrollY
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        const y = window.scrollY
        const dy = y - last
        if (Math.abs(dy) < 8) return
        last = y
        const atEdge = y < 80 || y + window.innerHeight >= document.documentElement.scrollHeight - 80
        setHidden(dy > 0 && !atEdge)
      })
    }
    /*
     * 🛑 BACK IN THE APP, THE BUBBLE IS BACK. Hidden is only ever cleared by a scroll UP, so leaving the app
     * mid-scroll-down and returning left it gone until the reader happened to scroll the right way — the
     * owner's "sometimes disappeared" (2026-12-19). A return to the page starts from shown.
     */
    const onReturn = () => {
      if (document.visibilityState === 'hidden') return
      last = window.scrollY
      setHidden(false)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener('pageshow', onReturn)
    return () => {
      window.removeEventListener('scroll', onScroll)
      document.removeEventListener('visibilitychange', onReturn)
      window.removeEventListener('pageshow', onReturn)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [enabled])
  return hidden
}

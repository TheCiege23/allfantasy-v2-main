'use client'

/**
 * D.6.1 — Sleeper-style right-dock tabs.
 *
 * FOUR tabs since 2026-11-19: QUEUE | MY TEAM | CHIMMY | CHAT (+ TEAMS in an auction).
 * There were eight. Intel, Draft intelligence and AF Legacy were three views of Chimmy's
 * read on the draft and now live inside the Chimmy tab; Activity duplicated the pick cards
 * the chat already shows. A stored preference for a removed tab opens Chimmy.
 * Only the active tab fills the dock body. Inactive tab BODIES stay mounted
 * (display:none via CSS) so:
 *   - the Roster tab keeps updating in real-time when picks land while you're
 *     looking at Queue
 *   - the Chat scroll position survives a tab switch
 *   - QueuePanel reorders / autopick / draft button state stays correct
 *
 * Persists the active tab across reloads via localStorage so power-users land
 * on whichever tab they last used.
 *
 * Pure layout/UI — no draft-engine, timer-engine, or AI-ADP logic touched.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

export type DraftRightDockTab = 'queue' | 'teams' | 'chimmy' | 'roster' | 'chat'

/** Tabs that existed before 2026-11-19; a stored choice of one of them opens Chimmy. */
const MERGED_INTO_CHIMMY = new Set(['intel', 'war_room', 'activity'])

const TAB_PREF_KEY = 'af:draft-right-dock-active-tab'

interface DraftRightDockTabsProps {
  queueBody: ReactNode
  /** "My team": the viewer's roster, with a switcher to look at any other team. */
  rosterBody: ReactNode
  /**
   * Chimmy, the draft assistant. Optional like the others, and mounted on first open rather than
   * with the dock: it is a chat surface with its own requests, and most visits never open it.
   */
  chimmyBody?: ReactNode
  /**
   * Auction only: every team's budget, max bid and spots, plus recent wins. Moved here from above
   * the board (2026-11-15) so the auction stage stays compact and the player pool in view.
   */
  teamsBody?: ReactNode
  /** Label for the Teams tab (localized by the caller). */
  teamsLabel?: string
  chatBody: ReactNode
  /** Default tab when no preference stored. Spec calls for "Queue". */
  defaultTab?: DraftRightDockTab
  /** Override active tab from outside (e.g. tests / programmatic switch). */
  activeTabOverride?: DraftRightDockTab | null
  /**
   * One-shot switch from outside (an "Ask Chimmy" button). Unlike `activeTabOverride` it does not
   * pin the tab: the user can move away afterwards. Bump `key` to request the same tab again.
   */
  openTabRequest?: { tab: DraftRightDockTab; key: number } | null
  /** Optional badge counts surfaced on the tab labels (e.g. queue length). */
  queueCount?: number
  /** When supplied, Queue and auction Teams lead and the other tabs are revealed on demand. */
  toolsLabel?: string
  testIdBase?: string
}

const BASE_TABS: ReadonlyArray<{ id: DraftRightDockTab; label: string }> = [
  { id: 'queue', label: 'Queue' },
  { id: 'teams', label: 'Teams' },
  { id: 'roster', label: 'My team' },
  { id: 'chimmy', label: 'Chimmy' },
  { id: 'chat', label: 'Chat' },
]

export function DraftRightDockTabs({
  queueBody,
  rosterBody,
  chimmyBody = null,
  teamsBody = null,
  teamsLabel,
  chatBody,
  defaultTab = 'queue',
  activeTabOverride = null,
  openTabRequest = null,
  queueCount,
  toolsLabel,
  testIdBase = 'draft-right-dock',
}: DraftRightDockTabsProps) {
  const [activeTab, setActiveTab] = useState<DraftRightDockTab>(defaultTab)
  const [toolsOpen, setToolsOpen] = useState(false)

  // Restore preference on first paint.
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(TAB_PREF_KEY)
      if (v === 'queue' || v === 'teams' || v === 'chimmy' || v === 'roster' || v === 'chat') setActiveTab(v)
      else if (v && MERGED_INTO_CHIMMY.has(v)) setActiveTab('chimmy')
    } catch {
      /* ignore */
    }
  }, [])

  // Persist on change.
  useEffect(() => {
    try {
      window.localStorage.setItem(TAB_PREF_KEY, activeTab)
    } catch {
      /* ignore */
    }
  }, [activeTab])

  /*
   * A tab is offered only when its body exists. Without this an "Activity" tab would appear for
   * every caller and open onto nothing — and a stored preference could restore the reader into
   * that empty tab on their next visit.
   */
  const tabs = BASE_TABS.filter(
    (tab) =>
      (tab.id !== 'teams' || Boolean(teamsBody)) &&
      (tab.id !== 'chimmy' || Boolean(chimmyBody)),
  )
  const rawEffectiveTab = activeTabOverride ?? activeTab
  /*
   * A stored preference can point at a tab this caller does not offer — someone who last used
   * Activity in a league that has it, opening one that does not. Fall back rather than render an
   * empty dock.
   */
  const effectiveTab = tabs.some((t) => t.id === rawEffectiveTab) ? rawEffectiveTab : defaultTab

  const visibleTabs = toolsLabel && !toolsOpen
    ? tabs.filter(({ id }) => id === 'queue' || id === 'teams' || id === effectiveTab)
    : tabs
  const tablistId = `${testIdBase}-tablist`

  const onSelect = useCallback((id: DraftRightDockTab) => {
    setActiveTab(id)
    setToolsOpen(false)
  }, [])

  const openTabKey = openTabRequest?.key
  const openTabTarget = openTabRequest?.tab
  useEffect(() => {
    if (openTabKey == null || !openTabTarget) return
    setActiveTab(openTabTarget)
  }, [openTabKey, openTabTarget])

  /* Chimmy mounts the first time its tab is shown and then stays mounted, so the conversation
     survives switching away — the same reason the other bodies stay mounted. */
  const [chimmyMounted, setChimmyMounted] = useState(false)
  useEffect(() => {
    if (effectiveTab === 'chimmy') setChimmyMounted(true)
  }, [effectiveTab])

  return (
    <section
      data-testid={testIdBase}
      data-active-tab={effectiveTab}
      aria-label="Draft right dock"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-l-xl border-l border-white/[0.06] bg-[#0d1424]"
    >
      {/* Tab header row. Active tab is white with a solid underline, as on the board; inactives are muted. */}
      <div className="flex shrink-0 items-start border-b border-white/[0.05] bg-[#101a30]">
        <div
          role="tablist"
          aria-label="Draft right dock tabs"
          id={tablistId}
          data-testid={tablistId}
          className={`flex min-w-0 flex-1 overflow-x-auto ${toolsLabel ? 'flex-wrap' : ''}`}
        >
          {visibleTabs.map((tab) => {
            const isActive = effectiveTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`${testIdBase}-panel-${tab.id}`}
                id={`${testIdBase}-tab-${tab.id}`}
                data-testid={`${testIdBase}-tab-${tab.id}`}
                onClick={() => onSelect(tab.id)}
                tabIndex={isActive ? 0 : -1}
                onFocus={(event) => event.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })}
                onKeyDown={(event) => {
                  const count = visibleTabs.length
                  const index = visibleTabs.findIndex((entry) => entry.id === tab.id)
                  const next = event.key === 'ArrowRight' ? (index + 1) % count : event.key === 'ArrowLeft' ? (index + count - 1) % count : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : -1
                  if (next < 0) return
                  event.preventDefault()
                  setActiveTab(visibleTabs[next]!.id)
                  event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
                }}
                className={`relative flex min-h-[44px] min-w-[80px] flex-1 shrink-0 items-center justify-center gap-1 px-2 py-2 text-xs font-semibold uppercase tracking-[0.14em] transition ${
                  isActive
                    ? 'text-white'
                    : 'text-[#8b91a7] hover:bg-[#1d2236] hover:text-white'
                }`}
              >
                <span>{tab.id === 'teams' && teamsLabel ? teamsLabel : tab.label}</span>
                {tab.id === 'queue' && typeof queueCount === 'number' && queueCount > 0 ? (
                  <span
                    className="inline-flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-white px-1 text-[11px] font-bold text-[#14172a]"
                    aria-label={`${queueCount} queued`}
                    data-testid={`${testIdBase}-queue-count`}
                  >
                    {queueCount}
                  </span>
                ) : null}
                {isActive ? (
                  <span
                    aria-hidden
                    className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-white"
                  />
                ) : null}
              </button>
            )
          })}
        </div>
        {toolsLabel ? (
          <button
            type="button"
            aria-expanded={toolsOpen}
            aria-controls={tablistId}
            onClick={() => setToolsOpen((open) => !open)}
            data-testid={`${testIdBase}-more`}
            className="flex min-h-[44px] shrink-0 items-center gap-1 border-l border-white/10 px-2.5 text-xs font-semibold text-cyan-100 hover:bg-white/8"
          >
            {toolsLabel}
            <ChevronDown aria-hidden className={`h-3.5 w-3.5 ${toolsOpen ? 'rotate-180' : ''}`} />
          </button>
        ) : null}
      </div>

      {/* Body. All three are mounted; only the active one is visible.
          Hidden bodies use `hidden` (display:none) so React state survives
          tab switches and timers/queues continue to render correctly. */}
      <div className="min-h-0 flex-1 overflow-hidden">
        <div
          role="tabpanel"
          id={`${testIdBase}-panel-queue`}
          aria-labelledby={`${testIdBase}-tab-queue`}
          data-testid={`${testIdBase}-panel-queue`}
          aria-hidden={effectiveTab !== 'queue'}
          className={effectiveTab === 'queue' ? 'flex h-full min-h-0 flex-col overflow-hidden' : 'hidden'}
        >
          {queueBody}
        </div>
        {teamsBody ? (
          <div
            role="tabpanel"
            id={`${testIdBase}-panel-teams`}
            aria-labelledby={`${testIdBase}-tab-teams`}
            data-testid={`${testIdBase}-panel-teams`}
            aria-hidden={effectiveTab !== 'teams'}
            className={effectiveTab === 'teams' ? 'flex h-full min-h-0 flex-col overflow-auto px-2' : 'hidden'}
          >
            {teamsBody}
          </div>
        ) : null}
        {chimmyBody ? (
          <div
            role="tabpanel"
            id={`${testIdBase}-panel-chimmy`}
            aria-labelledby={`${testIdBase}-tab-chimmy`}
            data-testid={`${testIdBase}-panel-chimmy`}
            aria-hidden={effectiveTab !== 'chimmy'}
            className={effectiveTab === 'chimmy' ? 'flex h-full min-h-0 flex-col overflow-hidden' : 'hidden'}
          >
            {chimmyMounted || effectiveTab === 'chimmy' ? chimmyBody : null}
          </div>
        ) : null}
        <div
          role="tabpanel"
          id={`${testIdBase}-panel-roster`}
          aria-labelledby={`${testIdBase}-tab-roster`}
          data-testid={`${testIdBase}-panel-roster`}
          aria-hidden={effectiveTab !== 'roster'}
          className={effectiveTab === 'roster' ? 'flex h-full min-h-0 flex-col overflow-hidden' : 'hidden'}
        >
          {rosterBody}
        </div>
        <div
          role="tabpanel"
          id={`${testIdBase}-panel-chat`}
          aria-labelledby={`${testIdBase}-tab-chat`}
          data-testid={`${testIdBase}-panel-chat`}
          aria-hidden={effectiveTab !== 'chat'}
          className={effectiveTab === 'chat' ? 'flex h-full min-h-0 flex-col overflow-hidden' : 'hidden'}
        >
          {chatBody}
        </div>
      </div>
    </section>
  )
}

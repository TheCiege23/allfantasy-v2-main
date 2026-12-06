'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'

/**
 * The draft room's dock tabs below 1280px (Queue / Intel / Chat / AF Legacy / Commish Edit). At xl+
 * the room shows DraftRightDockTabs instead; this bar is what a tablet or small laptop gets.
 *
 * ⚠ ONE ROW, NEVER WRAPPED OR CLIPPED. This used to be an equal-width `grid-cols-5`, which at 768px —
 * the dock gets half of what the team aside leaves — gave each label ~55px, so the uppercase,
 * letter-spaced "COMMISH EDIT" and "AF LEGACY" overflowed their buttons. Each tab now keeps its label's
 * width (`whitespace-nowrap`, which flex's `min-width: auto` will not shrink below), still shares any
 * spare width (`flex-1`), and the row scrolls sideways when the tabs cannot all fit.
 *
 * Room v2 (2026-11): a tablet in portrait (768–1023px) has no room for the pool and the dock side
 * by side, so the room renders a second copy of this bar above both with a leading Players tab
 * (`playersTab`) and its own test ids (`testIdBase`); the pool and the dock then take turns.
 */
export type CenterDockTab = 'queue' | 'intel' | 'chat' | 'ai' | 'commish'

export function DraftCenterDockTabBar({
  active,
  onSelect,
  showCommish,
  redraftSnake,
  playersTab,
  toolsLabel,
  testIdBase = 'draft-bottom',
}: {
  active: CenterDockTab
  onSelect: (tab: CenterDockTab) => void
  /** Intel is not offered in an auction. */
  showIntel: boolean
  showCommish: boolean
  /** The redraft snake room's cyan styling. */
  redraftSnake: boolean
  /** Tablet bar only: a leading Players tab. While it is selected no dock tab reads as selected. */
  playersTab?: { label: string; selected: boolean; onSelect: () => void }
  /** When supplied, keep Players and Queue up front and reveal secondary tabs on demand. */
  toolsLabel?: string
  /** Test-id prefix: `${base}-dock-tabbar`, `${base}-tab-${id}`. */
  testIdBase?: string
}) {
  const tabs: Array<{ id: CenterDockTab; label: string }> = [
    // 2026-11-19: Intel and AF Legacy are one "Chimmy" tab, as in the desktop dock. `showIntel` is
    // kept for callers but no longer adds a tab.
    { id: 'queue', label: 'Queue' },
    { id: 'ai', label: 'Chimmy' },
    { id: 'chat', label: 'Chat' },
    ...(showCommish ? [{ id: 'commish' as const, label: 'Commish Edit' }] : []),
  ]
  const [toolsOpen, setToolsOpen] = useState(false)
  const visibleTabs = toolsLabel && !toolsOpen
    ? tabs.filter(({ id }) => id === 'queue' || (!playersTab?.selected && id === active))
    : tabs
  const tablistId = `${testIdBase}-dock-tabbar`
  const activeClass = (id: CenterDockTab) =>
    id === 'commish'
      ? 'bg-white/12 text-amber-100'
      : id === 'ai' && redraftSnake
        ? 'bg-gradient-to-r from-violet-500/30 to-fuchsia-500/15 text-violet-50 shadow-[0_0_22px_rgba(167,139,250,0.2)]'
        : redraftSnake
          ? 'bg-gradient-to-r from-cyan-500/25 to-violet-500/15 text-cyan-50 shadow-[0_0_20px_rgba(34,211,238,0.15)]'
          : 'bg-white/12 text-cyan-100'

  return (
    <div
      className={`flex items-start gap-1 border-b px-2 py-1.5 ${
        redraftSnake
          ? 'border-cyan-500/15 bg-[linear-gradient(180deg,rgba(15,23,42,0.95),rgba(5,12,24,0.98))] shadow-[inset_0_1px_0_rgba(34,211,238,0.08)]'
          : 'border-white/8 bg-[#0a1228]'
      }`}
    >
      <div
        role="tablist"
        id={tablistId}
        data-testid={tablistId}
        className={`flex min-w-0 flex-1 gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [-webkit-overflow-scrolling:touch] ${toolsLabel ? 'flex-wrap' : ''}`}
      >
        {playersTab ? (
          <button
            type="button"
            role="tab"
            aria-selected={playersTab.selected}
            onClick={() => {
              playersTab.onSelect()
              setToolsOpen(false)
            }}
            data-testid={`${testIdBase}-tab-players`}
            className={`min-h-[40px] flex-1 shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-[12px] font-semibold uppercase tracking-[0.08em] transition-colors ${
              playersTab.selected ? activeClass('queue') : 'text-white/55 hover:bg-white/5'
            }`}
          >
            {playersTab.label}
          </button>
        ) : null}
        {visibleTabs.map((tab) => {
          const selected = active === tab.id && !playersTab?.selected
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => {
                onSelect(tab.id)
                setToolsOpen(false)
              }}
              data-testid={`${testIdBase}-tab-${tab.id}`}
              className={`${playersTab ? 'min-h-[40px] text-[12px]' : 'min-h-[32px] text-[11px]'} flex-1 shrink-0 whitespace-nowrap rounded-md px-2 py-1 font-semibold uppercase tracking-[0.08em] transition-colors ${
                selected ? activeClass(tab.id) : 'text-white/55 hover:bg-white/5'
              }`}
            >
              {tab.label}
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
          className="flex min-h-10 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-semibold text-cyan-100 hover:bg-white/8"
        >
          {toolsLabel}
          <ChevronDown aria-hidden className={`h-3.5 w-3.5 ${toolsOpen ? 'rotate-180' : ''}`} />
        </button>
      ) : null}
    </div>
  )
}

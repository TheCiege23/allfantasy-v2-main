"use client"

import { useState, useEffect, useCallback } from "react"
import { useSearchParams } from "next/navigation"
import type { ReactNode } from "react"
import LeagueTabNav, { LEAGUE_SHELL_TABS, type LeagueShellTab } from "@/components/app/LeagueTabNav"

export default function LeagueShell({
  leagueName,
  initialTab,
  renderTab,
  tabs,
  leagueModeLabel,
}: {
  leagueName: string
  initialTab?: LeagueShellTab
  renderTab: (tab: LeagueShellTab) => ReactNode
  tabs?: LeagueShellTab[]
  /** e.g. "Redraft" or "Dynasty" so users can tell league type at a glance */
  leagueModeLabel?: string
}) {
  const requestedTab = useSearchParams()?.get("tab")
  const nextTab = (tabs ?? LEAGUE_SHELL_TABS).find((tab) => tab === requestedTab) ?? initialTab ?? "Overview"
  const [activeTab, setActiveTab] = useState<LeagueShellTab>(nextTab)

  useEffect(() => {
    setActiveTab(nextTab)
  }, [nextTab])

  const handleTabChange = useCallback((tab: LeagueShellTab) => {
    setActiveTab(tab)
    // These panels are rendered by this client component. Change the shareable URL
    // without fetching a new server component tree.
    const url = new URL(window.location.href)
    url.searchParams.set("tab", tab)
    window.history.replaceState(null, "", url)
  }, [])

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 space-y-4">
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold">{leagueName}</h1>
          {leagueModeLabel && (
            <span className="rounded-full bg-cyan-500/20 px-2.5 py-0.5 text-xs font-medium text-cyan-200" title={`League type: ${leagueModeLabel}`}>
              {leagueModeLabel}
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-white/60">Sleeper-style league shell with tabbed workflows and shared Chimmy context.</p>
      </section>
      <LeagueTabNav activeTab={activeTab} onChange={handleTabChange} tabs={tabs} />
      {renderTab(activeTab)}
    </main>
  )
}



'use client'

import './salary-cap.css'
import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import {
  Settings,
  ChevronDown,
  MessageSquare,
  Zap,
} from 'lucide-react'
import type { SalaryCapSummary, SalaryCapView } from './types'
import { CapDashboard } from './CapDashboard'
import { ContractsPage } from './ContractsPage'
import { TeamBuilderView } from './TeamBuilderView'
import { StartupAuctionView } from './StartupAuctionView'
import { SalaryCapAIPanel } from './SalaryCapAIPanel'
import { SalaryCapRulesView } from './SalaryCapRulesView'
import { SpecialtyShell } from '@/components/league/specialty/SpecialtyShell'
import { SalaryCapSpecialtyHome } from '@/components/league/specialty/salary/SalaryCapSpecialtyHome'
import { SalaryCapBidCheck } from '@/components/league/specialty/salary/SalaryCapBidCheck'
import { ImportedContractsUpload } from './ImportedContractsUpload'

interface SalaryCapHomeProps {
  leagueId: string
  /** The view a league-workspace tab opens (lib/salary-cap/workspaceTabs.ts). */
  initialView?: SalaryCapView
  /**
   * Inside the league workspace, whose sidebar / Section picker lists every Salary Cap view and links Chat, Waivers,
   * Trades and Settings. The quick-link row and the in-page tab row / View menu would be a second and third way to
   * navigate (the same duplication Big Brother had), so they are not drawn. A child view's "Back" returns to the
   * cap home view, as before.
   */
  shellNav?: boolean
}

const VIEW_LABELS: Record<SalaryCapView, string> = {
  home: 'Home',
  'cap-dashboard': 'Cap Dashboard',
  contracts: 'Contracts',
  'team-builder': 'Team Builder',
  draft: 'Draft & Contracts',
  ai: 'Chimmy Tools',
  rules: 'Rules & Settings',
}

export function SalaryCapHome({ leagueId, initialView = 'home', shellNav = false }: SalaryCapHomeProps) {
  const [summary, setSummary] = useState<SalaryCapSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<SalaryCapView>(initialView)
  useEffect(() => {
    setView(initialView)
  }, [initialView])
  /** The free-agent bid check (specialty handoff SalaryCapBid) — a full-screen view over the home. */
  const [bidOpen, setBidOpen] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/salary-cap/summary`, {
        cache: 'no-store',
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(data.error ?? `Error ${res.status}`)
        setSummary(null)
        return
      }
      const data = await res.json()
      setSummary(data)
    } catch {
      setError('Failed to load salary cap summary')
      setSummary(null)
    } finally {
      setLoading(false)
    }
  }, [leagueId])

  useEffect(() => {
    load()
  }, [load])

  if (loading && !summary) {
    return (
      <div className="flex min-h-[200px] items-center justify-center rounded-xl border border-[var(--line)] bg-white/[0.03] p-8">
        <p className="text-sm text-[var(--text2)]">Loading Salary Cap League…</p>
      </div>
    )
  }

  if (error && !summary) {
    return (
      <div className="rounded-xl border border-[var(--line2)] bg-[var(--warn-soft)] p-4">
        <p className="text-sm text-[var(--warn)]">{error}</p>
        <button
          type="button"
          onClick={() => load()}
          className="mt-2 text-xs text-[var(--accent)] hover:underline"
        >
          Retry
        </button>
      </div>
    )
  }

  const noBudget = !!summary && !summary.ledger && !!(summary.leagueTeams || summary.contractsNote)
  if (bidOpen && summary && !noBudget) {
    return (
      <SpecialtyShell format="salary" testId="salary-specialty">
        <SalaryCapBidCheck summary={summary} onBack={() => setBidOpen(false)} waiversHref={`/league/${leagueId}?tab=Waivers`} />
      </SpecialtyShell>
    )
  }

  return (
    <SpecialtyShell format="salary" testId="salary-specialty">
    <div className="space-y-6">
      {/* Shown above every cap view: an imported league whose contracts AllFantasy does not hold. */}
      {summary?.contractsNote ? (
        <p role="note" data-testid="salary-cap-imported-note" className="rounded-xl border border-[var(--line2)] bg-[var(--warn-soft)] p-4 text-sm text-[var(--warn)]">
          {summary.contractsNote}
        </p>
      ) : null}
      {summary?.canImportContracts ? <ImportedContractsUpload leagueId={leagueId} onSaved={() => void load()} /> : null}
      {view === 'home' && summary && (
        <SalaryCapSpecialtyHome
          summary={summary}
          onOpenContracts={() => setView('contracts')}
          onOpenBid={() => setBidOpen(true)}
          tradesHref={`/league/${leagueId}?tab=Trades`}
        />
      )}

      {!shellNav ? (
      <>
      {/* Quick links */}
      <div className="flex flex-wrap gap-2">
        <Link
          href={`/league/${leagueId}?tab=Chat`}
          className="inline-flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--chip)] px-4 py-2 text-sm text-[var(--text)] hover:bg-[var(--chip)]"
        >
          <MessageSquare className="h-4 w-4" /> Chat
        </Link>
        <Link
          href={`/league/${leagueId}?tab=Waivers`}
          className="inline-flex items-center gap-2 rounded-xl border border-[var(--line2)] bg-[var(--warn-soft)] px-4 py-2 text-sm text-[var(--warn)] hover:bg-[var(--warn-soft)]"
        >
          <Zap className="h-4 w-4" /> Waivers
        </Link>
        <Link
          href={`/league/${leagueId}?tab=Trades`}
          className="inline-flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--chip)] px-4 py-2 text-sm text-[var(--text)] hover:bg-[var(--chip)]"
        >
          Trades
        </Link>
        <Link
          href={`/league/${leagueId}?tab=Settings`}
          className="inline-flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--chip)] px-4 py-2 text-sm text-[var(--text)] hover:bg-[var(--chip)]"
        >
          <Settings className="h-4 w-4" /> Settings
        </Link>
      </div>

      {/* View switcher (mobile dropdown, desktop tabs) */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-[var(--muted)] sm:hidden">View:</span>
        <div className="relative sm:hidden">
          <select
            value={view}
            onChange={(e) => setView(e.target.value as SalaryCapView)}
            className="rounded-xl border border-[var(--line)] bg-[var(--chip)] py-2 pl-3 pr-8 text-sm text-[var(--text)] appearance-none focus:outline-none focus:ring-2 focus:ring-cyan-500/50"
          >
            {(Object.keys(VIEW_LABELS) as SalaryCapView[]).map((v) => (
              <option key={v} value={v}>
                {VIEW_LABELS[v]}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
        </div>
        <div className="hidden flex-wrap gap-1 sm:flex">
          {(Object.keys(VIEW_LABELS) as SalaryCapView[]).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={`rounded-lg px-3 py-1.5 text-sm ${
                view === v
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'bg-[var(--chip)] text-[var(--text2)] hover:bg-[var(--chip)]'
              }`}
            >
              {VIEW_LABELS[v]}
            </button>
          ))}
        </div>
      </div>
      </>
      ) : null}

      {/* The sub-views follow the app's mode (2026-11-23): Salary Cap joined the shell's light tokens and the views read
          /core tokens, so the af-draft-dark opt-out (2026-11-07) is gone. */}
      {view !== 'home' ? (
      <div data-cap-subview={view}>
      {noBudget && ['cap-dashboard', 'team-builder', 'ai'].includes(view) ? (
        <section className="rounded-2xl border border-[var(--line)] p-6">
          <h2>Team budget unavailable</h2>
          <p className="mt-3">{summary?.contractsNote ? 'Projections will appear when the contracts are on file.' : 'Select a team with a salary cap to see its budget.'}</p>
          <button type="button" className="cap-action mt-4" onClick={() => setView('contracts')}>Browse contracts</button>
        </section>
      ) : <>
      {view === 'cap-dashboard' && summary && (
        <CapDashboard summary={summary} leagueId={leagueId} onUpdated={() => void load()} onBack={shellNav ? undefined : () => setView('home')} />
      )}
      {view === 'contracts' && summary && (
        <ContractsPage summary={summary} leagueId={leagueId} onUpdated={() => void load()} onBack={shellNav ? undefined : () => setView('home')} />
      )}
      {view === 'team-builder' && summary && (
        <TeamBuilderView summary={summary} leagueId={leagueId} onBack={shellNav ? undefined : () => setView('home')} />
      )}
      {view === 'draft' && summary && (
        <StartupAuctionView summary={summary} leagueId={leagueId} onBack={shellNav ? undefined : () => setView('home')} />
      )}
      {view === 'ai' && summary && (
        <SalaryCapAIPanel summary={summary} leagueId={leagueId} onBack={shellNav ? undefined : () => setView('home')} />
      )}
      {view === 'rules' && summary && (
        <SalaryCapRulesView summary={summary} leagueId={leagueId} onBack={shellNav ? undefined : () => setView('home')} onRulesChanged={load} />
      )}
      </>}
      </div>
      ) : null}
    </div>
    </SpecialtyShell>
  )
}

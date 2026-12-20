'use client'

import { useState } from 'react'
import { Settings, ArrowLeft, Pencil } from 'lucide-react'
import { SALARY_CAP_FAQ } from '@/lib/salary-cap/faq'
import { formatTagWindowEnd } from '@/lib/salary-cap/tagWindow'
import { SalaryCapSettingsEditor } from './SalaryCapSettingsEditor'
import type { SalaryCapSummary } from './types'

export function SalaryCapRulesView({
  summary,
  leagueId,
  onBack,
  onRulesChanged,
}: {
  summary: SalaryCapSummary
  leagueId: string
  /** Absent inside the league workspace, whose sidebar already navigates (SalaryCapHome `shellNav`). */
  onBack?: () => void
  /** Reloads the summary after the commissioner saves new rules. */
  onRulesChanged?: () => void
}) {
  const c = summary.config
  const [editing, setEditing] = useState(false)
  const extensionYears = Math.max(0, Math.min(3, c.contractMaxYears - 1))

  return (
    <div className="space-y-6">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm text-[var(--text2)] hover:text-[var(--text)]"
        >
          <ArrowLeft className="h-4 w-4" /> Back
        </button>
      ) : null}

      {editing ? (
        <SalaryCapSettingsEditor
          leagueId={leagueId}
          config={c}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false)
            onRulesChanged?.()
          }}
        />
      ) : (
      <section className="rounded-2xl border border-[var(--line)] bg-white/[0.03] p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-[var(--text)]">
            <Settings className="h-5 w-5 text-[var(--text2)]" />
            Rules & settings
          </h2>
          {summary.canEditRules ? (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[var(--line)] px-4 text-sm font-medium text-[var(--text)] hover:border-[var(--accent)]"
            >
              <Pencil className="h-4 w-4" /> Edit rules
            </button>
          ) : null}
        </div>

        <details className="cap-guide mb-6" open>
          <summary>Manager’s guide</summary>
          <ol className="mt-3 space-y-3">
            <li><strong>Plan the draft.</strong> {c.startupDraftType === 'auction'
              ? <>A ${c.startupCap} cap with ${c.auctionHoldback} held back leaves ${Math.max(0, c.startupCap - c.auctionHoldback)} for the auction. Reserve at least ${c.minimumSalary} for each other open slot.</>
              : 'Use the contract limits below when planning your draft.'}</li>
            <li><strong>Check all five seasons.</strong> Cap space subtracts active salaries and dead money. The forecast includes recorded rollover only. Check a bid before committing future salary.</li>
            <li><strong>Review expiring deals.</strong> {c.extensionsEnabled
              ? `Extend in the final season before ${c.extensionWindowEndsAt ? formatTagWindowEnd(c.extensionWindowEndsAt) : 'renewal'}. The new salary applies immediately.`
              : 'Extensions are off.'} {c.franchiseTagEnabled ? 'A tag covers next season. Check the window below before renewal.' : 'Tags are off.'}</li>
            <li><strong>Rookie options.</strong> {c.rookieOptionEnabled
              ? `In the last season of a rookie contract, keep the player one more year at that salary${c.capGrowthPercent ? ` plus ${c.capGrowthPercent}%` : ''}.`
              : 'Off in this league.'} Rookie terms vary by round within the league limits. Round two uses {c.rookieContractYears} seasons.</li>
          </ol>
        </details>
        <h3 className="mb-2 text-sm font-medium text-[var(--text)]">Salary cap</h3>
        <dl className="mb-6 grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-[var(--muted)]">Startup cap</dt><dd className="text-[var(--text)]">${c.startupCap}</dd></div>
          <div><dt className="text-[var(--muted)]">Cap growth</dt><dd className="text-[var(--text)]">{c.capGrowthPercent}%</dd></div>
          <div><dt className="text-[var(--muted)]">Rollover</dt><dd className="text-[var(--text)]">{c.rolloverEnabled ? `Yes (max $${c.rolloverMax})` : 'No'}</dd></div>
          <div><dt className="text-[var(--muted)]">Practice squad</dt><dd className="text-[var(--text)]">Counts {c.practiceSquadCapPercent ?? 100}% of salary</dd></div>
          <div><dt className="text-[var(--muted)]">Cap floor</dt><dd className="text-[var(--text)]">{c.capFloorEnabled && c.capFloorAmount != null ? `$${c.capFloorAmount}` : 'Off'}</dd></div>
        </dl>

        <h3 className="mb-2 text-sm font-medium text-[var(--text)]">Contract</h3>
        <dl className="mb-6 grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-[var(--muted)]">Min / max years</dt><dd className="text-[var(--text)]">{c.contractMinYears}–{c.contractMaxYears}</dd></div>
          <div><dt className="text-[var(--muted)]">Round two rookie years</dt><dd className="text-[var(--text)]">{c.rookieContractYears}</dd></div>
          <div><dt className="text-[var(--muted)]">Minimum salary</dt><dd className="text-[var(--text)]">${c.minimumSalary}</dd></div>
          <div><dt className="text-[var(--muted)]">Dead money</dt><dd className="text-[var(--text)]">{c.deadMoneyEnabled ? `${c.deadMoneyCurrentPercent ?? 100}% this season, then ${c.deadMoneyPercentPerYear}% of each later year. Practice squad: ${c.practiceSquadDeadPercent ?? 25}% this season only.` : 'Off'}</dd></div>
          <div><dt className="text-[var(--muted)]">Multi-year bids</dt><dd className="text-[var(--text)]">{c.bidDiscountPercentPerYear ? `${c.bidDiscountPercentPerYear}% off the salary per extra season` : 'No discount'}</dd></div>
          <div><dt className="text-[var(--muted)]">Rookie option</dt><dd className="text-[var(--text)]">{c.rookieOptionEnabled ? 'On' : 'Off'}</dd></div>
          <div><dt className="text-[var(--muted)]">Extensions</dt><dd className="text-[var(--text)]">{c.extensionsEnabled ? `1 per team per season, up to ${extensionYears} added season${extensionYears === 1 ? '' : 's'}${c.extensionWindowEndsAt ? ` · ${Date.parse(c.extensionWindowEndsAt) <= Date.now() ? 'closed' : 'closes'} ${formatTagWindowEnd(c.extensionWindowEndsAt)}` : ''}` : 'Off'}</dd></div>
          <div><dt className="text-[var(--muted)]">Franchise tag</dt><dd className="text-[var(--text)]">{!c.franchiseTagEnabled ? 'Off' : c.offseasonPhaseEndsAt ? `On · window ${Date.parse(c.offseasonPhaseEndsAt) <= Date.now() ? 'closed' : 'closes'} ${formatTagWindowEnd(c.offseasonPhaseEndsAt)}` : 'On'}</dd></div>
          <div><dt className="text-[var(--muted)]">Restricted free agency</dt><dd className="text-[var(--text)]">{c.restrictedFreeAgencyEnabled
            ? `Tender pays ${c.tenderRaisePercent ?? 10}% more. ${c.tenderMatchDays ?? 3} ${c.tenderMatchDays === 1 ? 'day' : 'days'} to match an offer, or take ${c.tenderCompensationRound === 0 ? 'no pick' : `a round ${c.tenderCompensationRound ?? 1} pick`}.`
            : 'Off'}</dd></div>
        </dl>

        <h3 className="mb-2 text-sm font-medium text-[var(--text)]">Draft</h3>
        <dl className="mb-6 grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-[var(--muted)]">Startup</dt><dd className="text-[var(--text)] capitalize">{c.startupDraftType?.replace(/_/g, ' ')}</dd></div>
          <div><dt className="text-[var(--muted)]">Future draft</dt><dd className="text-[var(--text)] capitalize">{c.futureDraftType?.replace(/_/g, ' ')}</dd></div>
          <div><dt className="text-[var(--muted)]">Auction holdback</dt><dd className="text-[var(--text)]">${c.auctionHoldback}{c.holdbackUntilDraftsFinish && c.auctionHoldback > 0 ? ', locked until drafts finish' : ''}</dd></div>
          <div><dt className="text-[var(--muted)]">Weighted lottery</dt><dd className="text-[var(--text)]">{c.weightedLotteryEnabled ? 'On' : 'Off'}</dd></div>
        </dl>

        {c.offseasonPhase && (
          <p className="text-xs text-[var(--muted)]">Current offseason phase: {c.offseasonPhase}</p>
        )}

        <a
          href={`/league/${leagueId}?tab=Settings`}
          className="mt-4 inline-block text-sm text-[var(--accent)] hover:underline"
        >
          League Settings →
        </a>
      </section>
      )}

        <section className="rounded-2xl border border-[var(--line)] bg-white/[0.03] p-4 sm:p-6" aria-labelledby="salary-cap-faq">
          <h2 id="salary-cap-faq" className="mb-4 text-lg font-semibold text-[var(--text)]">Salary Cap FAQ</h2>
          <div className="divide-y divide-[var(--line)]">
            {SALARY_CAP_FAQ.map(({ q, a }) => (
              <details key={q}>
                <summary className="min-h-11 cursor-pointer content-center py-3 text-sm font-medium text-[var(--text)]">{q}</summary>
                <p className="pb-4 text-sm leading-6 text-[var(--text2)]">{a}</p>
              </details>
            ))}
          </div>
        </section>
    </div>
  )
}

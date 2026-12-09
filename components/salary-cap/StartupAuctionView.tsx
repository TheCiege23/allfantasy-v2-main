'use client'

import { Gavel, ArrowLeft, TrendingDown, Info } from 'lucide-react'
import type { SalaryCapSummary } from './types'

export function StartupAuctionView({
  summary,
  leagueId,
  onBack,
}: {
  summary: SalaryCapSummary
  leagueId: string
  /** Absent inside the league workspace, whose sidebar already navigates (SalaryCapHome `shellNav`). */
  onBack?: () => void
}) {
  const config = summary.config
  const isSnake = config.startupDraftType === 'snake'
  const isAuction = config.startupDraftType === 'auction' || !config.startupDraftType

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

      {/* Draft summary header */}
      <section className="rounded-2xl border border-[var(--line)] bg-white/[0.03] p-4 sm:p-6">
        <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold text-[var(--text)]">
          <Gavel className="h-5 w-5 text-[var(--good)]" />
          {isSnake ? 'Snake Salary-Scale Draft' : 'Startup Auction Draft'}
        </h2>

        <dl className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface2)] p-3">
            <dt className="text-xs text-[var(--muted)]">Startup draft type</dt>
            <dd className="text-sm font-medium text-[var(--text)] capitalize">
              {isSnake ? 'Snake (salary scale)' : 'Auction'}
            </dd>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface2)] p-3">
            <dt className="text-xs text-[var(--muted)]">Future acquisition draft</dt>
            <dd className="text-sm font-medium text-[var(--text)] capitalize">
              {config.futureDraftType?.replace(/_/g, ' ') ?? 'Snake (rookie scale)'}
            </dd>
          </div>
          {isAuction && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface2)] p-3">
              <dt className="text-xs text-[var(--muted)]">Auction holdback</dt>
              <dd className="text-sm font-medium text-[var(--text)]">${config.auctionHoldback}</dd>
            </div>
          )}
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface2)] p-3">
            <dt className="text-xs text-[var(--muted)]">Rookie contract years</dt>
            <dd className="text-sm font-medium text-[var(--text)]">{config.rookieContractYears} yrs</dd>
          </div>
        </dl>

        {/* Auction-specific info */}
        {isAuction && (
          <div className="mt-6 rounded-xl border border-[var(--line2)] bg-[var(--warn-soft)] p-4">
            <h3 className="mb-2 flex items-center gap-2 text-sm font-medium text-[var(--warn)]">
              <Info className="h-4 w-4" /> Auction salary rules
            </h3>
            <ul className="space-y-1 text-sm text-[var(--text2)]">
              <li>• Winning bid becomes the player&apos;s contract salary</li>
              <li>• Holdback (${config.auctionHoldback}) stays locked during the startup auction</li>
              <li>• Available cap = total cap − holdback until draft finishes</li>
              <li>• Contract years assigned per league settings ({config.rookieContractYears} yr default)</li>
              <li>• Cap legality checked before each bid — over-cap bids are rejected</li>
            </ul>
          </div>
        )}

        {/* Snake-specific info */}
        {isSnake && (
          <div className="mt-6 space-y-4">
            <div className="rounded-xl border border-[var(--accent-line)] bg-[var(--accent-soft)] p-4">
              <h3 className="mb-2 flex items-center gap-2 text-sm font-medium text-[var(--accent)]">
                <TrendingDown className="h-4 w-4" /> Rookie salary scale
              </h3>
              <p className="mb-3 text-sm text-[var(--text2)]">
                Every drafted player receives a salary based on their pick position — earlier picks
                cost more cap space, later picks are cheaper. Salaries are auto-assigned at draft
                time and persisted into player contracts immediately.
              </p>
              <p className="text-sm text-[var(--text2)]">
                Open the draft room to see the salary and contract term for each pick. Offline and Auto drafts use the same salary scale.
              </p>
            </div>

            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface2)] p-4 text-sm text-[var(--text2)]">
              <p className="font-medium text-[var(--text)] mb-1">Why snake salary scale?</p>
              <p>
                Snake salary-scale contracts mirror real-world rookie deals — top picks command
                premium salaries while late-round picks are cap-friendly bargains. Early picks are
                high-cost, high-upside assets. Later picks are cheap depth with minimal cap risk if
                they don&apos;t work out.
              </p>
            </div>
          </div>
        )}

        {/* Weighted lottery info */}
        {config.weightedLotteryEnabled && (
          <div className="mt-6 rounded-xl border border-[var(--accent-line)] bg-[var(--accent-soft)] p-4">
            <h3 className="mb-2 text-sm font-medium text-[var(--accent)]">Weighted lottery</h3>
            <p className="text-sm text-[var(--text2)]">
              Future rookie draft order is determined by weighted lottery. Non-playoff teams receive
              lottery balls based on final standings (worst record = most balls). Lottery seed is
              stored for audit transparency.
            </p>
            {summary.lottery?.order != null ? (
              <p className="mt-2 text-xs text-[var(--muted)]">
                Lottery result this season:{' '}
                {Array.isArray(summary.lottery.order)
                  ? `${(summary.lottery.order as unknown[]).length} slots resolved`
                  : '—'}
              </p>
            ) : null}
          </div>
        )}
      </section>

      {/* Contract lifecycle reminder */}
      <section className="rounded-2xl border border-[var(--line)] bg-white/[0.03] p-4 sm:p-6">
        <h3 className="mb-3 text-sm font-semibold text-[var(--text)]">Contract lifecycle</h3>
        <ul className="space-y-1.5 text-sm text-[var(--text2)]">
          <li>• Drafted players immediately receive contracts in the cap ledger</li>
          <li>• Contract salaries count against team cap from day 1</li>
          {config.deadMoneyEnabled && (
            <li>• Cutting a player before contract expiry creates a dead money cap charge</li>
          )}
          {config.extensionsEnabled && (
            <li>• Players in their final contract year can be extended (1 extension/team/season)</li>
          )}
          {config.franchiseTagEnabled && (
            <li>• Franchise tags retain expiring players at top-of-market salary (once per player)</li>
          )}
          {config.rolloverEnabled && (
            <li>• Unused cap up to ${config.rolloverMax} rolls over into the next season</li>
          )}
        </ul>
        <a
          href={`/league/${leagueId}?tab=Settings`}
          className="mt-4 inline-block text-sm text-[var(--accent)] hover:underline"
        >
          Configure draft & contract settings →
        </a>
      </section>
    </div>
  )
}

'use client'

import { Studio } from '@/components/chimmy/assist/Studio'
import { useMemo } from 'react'
import type { DraftIntelQueueEntry } from '@/lib/draft-intelligence'
import { DraftRoomAccordion } from '@/components/app/draft-room/DraftRoomAccordion'
import { formatSurvival, survivalTone } from '@/lib/draft-room/draftPulse'
import { DraftPlayerFace } from './DraftPlayerFace'

interface DraftIntelQueuePanelProps {
  loading: boolean
  headline: string | null
  picksUntilUser: number | null
  onClock: boolean
  queue: DraftIntelQueueEntry[]
  /** The viewer's next pick ("3.08"), which every percentage here refers to. Null hides them. */
  leftAtLabel?: string | null
  canDraft: boolean
  onDraftTopChoice?: () => void
  presentationVariant?: 'default' | 'redraft_snake'
  /** One-tap queue add when the intel row resolves to the live pool */
  onAddIntelSuggestion?: (entry: DraftIntelQueueEntry) => void
  /** The draft's sport, for each suggestion's crest when the pool row has none (registry crest, else the abbreviation). */
  sport?: string | null
}

/** The player list's bands and colours, so one chance never reads green there and amber here. */
const SURVIVAL_TEXT = { likely: 'text-emerald-300', coin_flip: 'text-amber-300', unlikely: 'text-rose-300' } as const
const SURVIVAL_BAR = { likely: 'bg-emerald-300', coin_flip: 'bg-amber-300', unlikely: 'bg-rose-300' } as const

export function DraftIntelQueuePanel({
  loading,
  headline,
  picksUntilUser,
  onClock,
  queue,
  leftAtLabel = null,
  canDraft,
  onDraftTopChoice,
  presentationVariant = 'default',
  onAddIntelSuggestion,
  sport,
}: DraftIntelQueuePanelProps) {
  const rs = presentationVariant === 'redraft_snake'
  const topAvailable = queue.find((entry) => !entry.isTaken) ?? null

  const collapsedSummary = useMemo(() => {
    const bits: string[] = []
    if (topAvailable?.playerName) bits.push(topAvailable.playerName)
    else if (headline?.trim()) bits.push(headline.trim())
    if (onClock) bits.push('You are on the clock')
    else if (picksUntilUser != null) bits.push(`${picksUntilUser} picks to you`)
    if (bits.length === 0) bits.push(loading ? 'Building lookahead…' : 'Waiting for intel window')
    return bits.join(' · ')
  }, [topAvailable?.playerName, headline, onClock, picksUntilUser, loading])

  const inner = (
    <>
      <div className="mt-1 space-y-2">
        {queue.length === 0 ? (
          <div
            className="rounded-xl border border-white/10 bg-white/5 px-2.5 py-3 text-sm text-slate-300"
            data-testid="draft-intel-empty"
          >
            {loading ? 'Refreshing draft intel…' : 'Chimmy will queue picks when you are five selections out.'}
          </div>
        ) : (
          queue.map((entry) => {
            const odds = !entry.isTaken && leftAtLabel ? entry.survival ?? null : null
            const tone = odds == null ? null : survivalTone(odds)
            return (
            <div
              key={`${entry.rank}-${entry.playerName}`}
              className="rounded-xl border border-white/10 bg-[#151b2e] px-2.5 py-2 transition-all"
              data-testid={`draft-intel-entry-${entry.rank}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-slate-200">
                      #{entry.rank}
                    </span>
                    <DraftPlayerFace name={entry.playerName} headshotUrl={entry.headshotUrl} teamLogoUrl={entry.teamLogoUrl} team={entry.team} position={entry.position} sport={sport} size={24} testIdBase="intel-queue-face" />
                    <span
                      className={`truncate text-sm font-semibold ${entry.isTaken ? 'line-through opacity-50' : 'text-white'}`}
                    >
                      {entry.playerName}
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-[11px] font-medium text-slate-400">
                      {entry.position}
                      {entry.team ? ` · ${entry.team}` : ''}
                    </span>
                  </div>
                  <p
                    className={`mt-1 text-[12px] ${entry.isTaken ? 'text-slate-500' : 'text-slate-300'}`}
                    data-testid={`draft-intel-entry-reason-${entry.rank}`}
                  >
                    {entry.reason}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {entry.isTaken || (odds != null && tone) ? (
                    <span
                      className={`text-[11px] font-semibold tabular-nums ${tone ? SURVIVAL_TEXT[tone] : 'text-rose-300'}`}
                      title={odds == null ? undefined : `About ${formatSurvival(odds)} chance ${entry.playerName} is still available at your next pick, from market ADP`}
                      data-testid={`draft-intel-entry-availability-${entry.rank}`}
                    >
                      {odds == null ? 'Taken' : `${formatSurvival(odds)} left @ ${leftAtLabel}`}
                    </span>
                  ) : null}
                  {!entry.isTaken && onAddIntelSuggestion ? (
                    <button
                      type="button"
                      onClick={() => onAddIntelSuggestion(entry)}
                      className="rounded-md border border-transparent bg-[#1d2236] px-2 py-0.5 text-[11px] font-semibold text-white/85 hover:bg-[#2a2f45] max-md:min-h-[44px] max-md:px-3"
                      data-testid={`draft-intel-add-queue-${entry.rank}`}
                    >
                      + Queue
                    </button>
                  ) : null}
                </div>
              </div>
              {odds != null && tone ? (
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/8" aria-hidden>
                  <div
                    className={`h-full rounded-full transition-all motion-reduce:transition-none ${SURVIVAL_BAR[tone]}`}
                    style={{ width: formatSurvival(odds) }}
                  />
                </div>
              ) : null}
            </div>
            )
          })
        )}
      </div>

      {topAvailable && !loading && !onClock && (
        <Studio key={topAvailable.playerName} initial="draft"
          seed={[sport, topAvailable.playerName, topAvailable.reason, headline].filter(Boolean).join('\n')} />
      )}
      {topAvailable && onDraftTopChoice ? (
        <button
          type="button"
          onClick={onDraftTopChoice}
          disabled={!canDraft}
          className="mt-4 w-full rounded-xl px-3 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
          style={{
            background: 'rgba(56, 189, 248, 0.92)',
            color: '#04101d',
          }}
          data-testid="draft-intel-draft-top-choice"
        >
          Draft {topAvailable.playerName}
        </button>
      ) : null}
      <p className="mt-2 text-[11px] text-white/45">
        Chimmy queue is advisory. Use your board context and league strategy before committing a pick.
      </p>
    </>
  )

  if (rs) {
    return (
      <div data-testid="draft-intel-queue-panel">
        <DraftRoomAccordion
          variant="redraft_snake"
          persistenceKey="af:draft:redraft:intel-queue"
          defaultOpen={false}
          title="Draft intelligence"
          collapsedSubtitle={collapsedSummary}
          testId="draft-intel-accordion"
        >
          <div className="rounded-lg border border-white/[0.06] bg-[#0d1424] p-2.5">
            <div className="mb-2.5 flex flex-wrap items-start justify-between gap-2 border-b border-white/[0.06] pb-2.5">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#8b91a7]">Chimmy queue · lookahead</p>
                <p className="mt-1 text-sm font-semibold text-white" data-testid="draft-intel-headline">
                  {headline || (loading ? 'Chimmy is building your queue…' : 'No active lookahead window yet.')}
                </p>
                <p className="mt-1 text-[11px] text-white/45">Assistant guidance, not deterministic pick lock.</p>
              </div>
              <div
                className="rounded-full border px-2.5 py-1 text-[11px] font-medium"
                style={{ borderColor: 'rgba(255,255,255,0.12)', color: 'rgba(191,219,254,0.95)' }}
                data-testid="draft-intel-picks-until-user"
              >
                {onClock
                  ? "You're on the clock"
                  : picksUntilUser == null
                    ? 'Waiting'
                    : `${picksUntilUser} picks away`}
              </div>
            </div>
            {inner}
          </div>
        </DraftRoomAccordion>
      </div>
    )
  }

  return (
    <section
      className="rounded-2xl border p-4"
      style={{
        borderColor: onClock ? 'rgba(103, 232, 249, 0.85)' : 'rgba(255,255,255,0.12)',
        background: 'linear-gradient(180deg, rgba(4,9,21,0.96), rgba(10,18,40,0.92))',
        boxShadow: onClock ? '0 0 0 1px rgba(103,232,249,0.2), 0 0 28px rgba(14,165,233,0.22)' : 'none',
      }}
      data-testid="draft-intel-queue-panel"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[#8b91a7]">
            Chimmy Queue
          </p>
          <p className="mt-1 text-sm font-semibold text-white" data-testid="draft-intel-headline">
            {headline || (loading ? 'Chimmy is building your queue…' : 'No active lookahead window yet.')}
          </p>
          <p className="mt-1 text-[11px] text-white/45">Assistant guidance, not deterministic pick lock.</p>
        </div>
        <div
          className="rounded-full border px-2.5 py-1 text-[11px] font-medium"
          style={{ borderColor: 'rgba(255,255,255,0.12)', color: 'rgba(191,219,254,0.95)' }}
          data-testid="draft-intel-picks-until-user"
        >
          {onClock
            ? "You're on the clock"
            : picksUntilUser == null
              ? 'Waiting'
              : `${picksUntilUser} picks away`}
        </div>
      </div>
      {inner}
    </section>
  )
}

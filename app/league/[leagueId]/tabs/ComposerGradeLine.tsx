'use client'

import type { SuggestionGrade } from '@/lib/trade-intel/partnerRanking'

/**
 * THE grade inside "Propose a Trade" (2026-09-28): on each suggested package, and on the deal being
 * composed. Both letters — yours first — the label, and the league values each way. A withheld grade
 * says why with no letter. See lib/league-trade-engine/proposalPackageGrades.ts.
 */
export function ComposerGradeLine({
  grade,
  partnerName,
  compact = false,
  testId = 'composer-grade',
}: {
  grade: SuggestionGrade | null | undefined
  partnerName?: string | null
  /** One line, for a package card. */
  compact?: boolean
  testId?: string
}) {
  if (!grade) return null
  if (!grade.graded) {
    return (
      <span data-testid={`${testId}-withheld`} className="mt-1 block text-[11px] leading-snug text-amber-200/80">
        Not graded: {grade.reason}
      </span>
    )
  }
  const them = partnerName?.trim() || 'Them'
  return (
    <span data-testid={testId} className="mt-1 block">
      <span className={compact ? 'text-[11px] font-semibold text-white/85' : 'text-[13px] font-bold text-white'}>
        {grade.leagueValueLetter
          ? grade.partnerForTheirTeam
            ? <>For your team: {grade.letter} · For {them}: {grade.partnerLetter} · League value: {grade.leagueValueLetter}</>
            : <>For your team: {grade.letter} · League value: You {grade.leagueValueLetter} · {them} {grade.partnerLetter}</>
          : <>Grade: You {grade.letter} · {them} {grade.partnerLetter}</>}
        {grade.label && !grade.leagueValueLetter ? <span className="font-normal text-white/60"> — {grade.label}</span> : null}
      </span>
      {compact ? null : (
        <span className="mt-0.5 block text-[11px] text-white/45">
          You get {Math.round(grade.getValue).toLocaleString()} for {Math.round(grade.giveValue).toLocaleString()} in league value
        </span>
      )}
      {/* A letter the standings moved says so. A package card stays one line. */}
      {compact ? null : [grade.standingNotes?.you ? `You: ${grade.standingNotes.you}` : null, grade.standingNotes?.partner ? `${them}: ${grade.standingNotes.partner}` : null]
        .filter((note): note is string => Boolean(note))
        .map((note) => <span key={note} data-testid={`${testId}-standing`} className="mt-0.5 block text-[11px] leading-snug text-white/70">{note}</span>)}
    </span>
  )
}

/**
 * THE grade for a 3 to 5 team deal (2026-12-02): one row per team, its letter and what it gets for what it
 * sends, then one line on whether the deal is even across every team. A team with no letter says why.
 */
export function ComposerMultiGrade({
  grade,
  viewerRosterId,
  nameOf,
}: {
  grade: { teams: Array<{ rosterId: string; grade: SuggestionGrade }>; fairness: { label: string } | null; reason?: string } | null | undefined
  viewerRosterId: string | null
  nameOf: (rosterId: string) => string
}) {
  if (!grade) return <span className="af-tp-hint">Add something for every team to see the grade.</span>
  if (grade.teams.length === 0) {
    return <span data-testid="composer-multi-grade-withheld" className="mt-1 block text-[11px] leading-snug text-amber-200/80">{grade.reason ?? 'This trade could not be graded just now.'}</span>
  }
  return (
    <span data-testid="composer-multi-grade" className="mt-1 block">
      {grade.teams.map((team) => {
        const g = team.grade
        const who = team.rosterId === viewerRosterId ? 'You' : nameOf(team.rosterId)
        return (
          <span key={team.rosterId} className="flex items-baseline justify-between gap-3 py-0.5">
            <span className="min-w-0 truncate text-[13px] font-semibold text-white">{who}</span>
            {g.graded ? (
              <span className="shrink-0 text-[13px] font-bold text-white">
                {g.leagueValueLetter ?? g.letter}
                <span className="ml-2 text-[11px] font-normal text-white/50">
                  gets {Math.round(g.getValue).toLocaleString()} for {Math.round(g.giveValue).toLocaleString()}
                </span>
              </span>
            ) : (
              <span className="min-w-0 text-right text-[11px] leading-snug text-amber-200/80">No grade: {g.reason}</span>
            )}
          </span>
        )
      })}
      {grade.fairness ? <span className="mt-1 block text-[12px] text-white/70" data-testid="composer-multi-fairness">{grade.fairness.label}</span> : null}
    </span>
  )
}

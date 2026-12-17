'use client'

import { GRADE_VERSION } from '@/lib/post-draft-manager-ranking/types'
import { useEffect, useState } from 'react'
import { buildDraftGrades, type DraftGradeLine, type DraftGradeRow, type DraftGradeTeam } from '@/lib/league-media/redraftLeagueHome'
import '@/components/league/native/redraft-home.css'

/**
 * Post-draft grades for Draft HQ: the persisted `DraftGrade` rows (`GET /api/leagues/[id]/draft-grades`,
 * a DB read — this never triggers the POST that computes them). Rows that name no team of this league
 * are dropped; with nothing left the card does not render.
 */
export function RedraftDraftGrades({ leagueId, season, teams, userTeamId }: { leagueId: string; season: string; teams: readonly DraftGradeTeam[]; userTeamId: string | null }) {
  const [lines, setLines] = useState<DraftGradeLine[] | null>(null)

  const [usesPickGrades, setUsesPickGrades] = useState(false)
  useEffect(() => {
    let cancelled = false
    setLines(null)
    setUsesPickGrades(false)
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft-grades?season=${encodeURIComponent(season)}`, { credentials: 'include', cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ rows?: Array<DraftGradeRow & { breakdown?: { gradeVersion?: string } }> }>) : null))
      .then((d) => {
        if (!cancelled && d) {
          setLines(buildDraftGrades(d.rows ?? null, teams, userTeamId))
          setUsesPickGrades(Boolean(d.rows?.length && d.rows.every(row => row.breakdown?.gradeVersion === GRADE_VERSION)))
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [leagueId, season, teams, userTeamId])

  if (!lines) return null
  return (
    <section className="rdh-card rdh-grades" aria-label="Draft grades" data-testid="redraft-draft-grades">
      <div className="rdh-card-head">
        <h2 className="rdh-label">Draft grades</h2>
        <span className="rdh-card-note">{season} draft</span>
      </div>
      <ol className="rdh-grade-list">
        {lines.map((line) => (
          <li key={line.teamId} data-own-team={line.isYou}>
            <span className="rdh-grade-letter" data-grade={line.grade[0]}>{line.grade}</span>
            <strong>{line.teamName}</strong>
            {line.isYou ? <span className="rdh-tag rdh-tag-you">You</span> : null}
            <span className="rdh-grade-score">{line.score}</span>
          </li>
        ))}
      </ol>
      {usesPickGrades && (
        <details className="rdh-grade-method">
          <summary>How grades work</summary>
          Grades compare roster construction and pick value across this league. A player with an average draft
          position (ADP) of 10 taken at pick 20 adds 10 spots of value. The score compares that gain with the
          rest of the round. Missing ADP adds no value. Auctions use roster construction alone.
        </details>
      )}
    </section>
  )
}

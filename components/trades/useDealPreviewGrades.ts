'use client'

/**
 * Every team's letter for a deal that has not been sent yet, from the league's one grader
 * (`/api/leagues/[leagueId]/trades/grade-preview`). Asked again shortly after the last change; an answer for a deal
 * the manager has already changed is dropped.
 */

import { useEffect, useRef, useState } from 'react'
import type { ComposerAsset } from '@/lib/league-trade-engine/proposalPackageGrades'
import type { SuggestionGrade } from '@/lib/trade-intel/partnerRanking'
import { standingReasons } from '@/lib/trades/gradeReasons'
import { pairGrades, type DealGrades } from '@/lib/trades/teamGrades'

export type PreviewMove = { from: string; to: string; asset: ComposerAsset }

const FAILED = 'This trade could not be graded just now.'
const WAIT_MS = 450

export function useDealPreviewGrades(args: {
  leagueId: string
  viewerRosterId: string
  /** The viewer first, then each partner. */
  teams: readonly string[]
  moves: readonly PreviewMove[]
  enabled: boolean
}): { grades: DealGrades | null; loading: boolean } {
  const { leagueId, viewerRosterId, enabled } = args
  const [grades, setGrades] = useState<DealGrades | null>(null)
  const [loading, setLoading] = useState(false)
  const seq = useRef(0)
  const key = JSON.stringify([args.teams, args.moves])

  useEffect(() => {
    const mine = ++seq.current
    setGrades(null)
    const [teams, moves] = JSON.parse(key) as [string[], PreviewMove[]]
    if (!enabled || teams.length < 2 || moves.length === 0) { setLoading(false); return }
    setLoading(true)
    const partner = teams.find((id) => id !== viewerRosterId)!
    const failed: DealGrades = { teams: teams.map((rosterId) => ({ rosterId, grade: { graded: false, reason: FAILED } })) }
    const body = teams.length === 2
      ? {
          give: moves.filter((m) => m.from === viewerRosterId).map((m) => m.asset),
          get: moves.filter((m) => m.from !== viewerRosterId).map((m) => m.asset),
          partnerRosterId: partner,
        }
      : { teams, moves }
    const timer = window.setTimeout(async () => {
      let next = failed
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/trades/grade-preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const data = (await res.json().catch(() => null)) as { grade?: SuggestionGrade; multi?: DealGrades & { reason?: string } } | null
        if (res.ok && data?.grade) {
          next = { teams: pairGrades(data.grade, viewerRosterId, partner), why: standingReasons(data.grade) }
        } else if (res.ok && data?.multi) {
          next = data.multi.teams.length
            ? { ...data.multi, why: standingReasons(data.multi.teams.find((t) => t.rosterId === viewerRosterId)?.grade) }
            : { teams: teams.map((rosterId) => ({ rosterId, grade: { graded: false, reason: data.multi!.reason ?? FAILED } })) }
        }
      } catch { /* `failed` says so */ }
      if (mine !== seq.current) return
      setGrades(next)
      setLoading(false)
    }, WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [key, enabled, leagueId, viewerRosterId])

  return { grades, loading }
}

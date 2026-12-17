import type { AttentionSignalType, DecisionOsAttentionSignal } from '@/lib/decision-os/attentionSignals'
import { sortAttentionSignals } from '@/lib/decision-os/attentionSignals'

/**
 * The Command Center's attention signals, folded into Your week (2026-11-14, owner's call).
 *
 * The Manager Hub (`/manager-hub`) was a second cross-league "what needs me" page beside Your week.
 * The owner's direction is that the decision backbone stays invisible and feeds the screen people
 * already use, so the signals Your week did NOT already cover now render inside its guide. The
 * Manager Hub page stays, for white-label tenants.
 *
 * WHICH SIGNALS. Only the format signals. Survivor: votes due, a closing speech owed, a challenge
 * locking unanswered, a trade window closing, a side-game pick due. Guilly (2026-12-16): a tied chop
 * waiting for its commissioner, and a chop auction to bid in. Nothing else on /core/week says any of
 * that. The rest of the attention queue was left out on purpose:
 *   - `guillotine_chop_zone` is the guide's own survival card, which ranks every elimination league;
 *   - lineups, deadlines and sync trouble are already the guide's own rows and the Blueprint's;
 *   - `manager_engagement_risk` describes the viewer to themselves and is built from an event store
 *     that is sparse in production (DashUserOs's header records the same coverage gap);
 *   - `manager_recommendation` needs a per-league User OS read on every visit to a hot page.
 *
 * PURE: the page loads the signals (`loadSurvivorFormatSignals`, `loadGuillotineFormatSignals`), this
 * only orders, caps and labels them. A signal for a league not in the viewer's list is dropped rather than linked blind.
 */

export type WeekNeed = {
  id: string
  leagueId: string
  leagueName: string
  title: string
  /** The action to take when the signal names one, otherwise its explanation. */
  detail: string
  tone: 'urgent' | 'soon' | 'info'
  href: string
  /** What the button opens, so it can say so. */
  opens: 'league' | 'tiebreak' | 'auction'
}

export const WEEK_NEEDS_LIMIT = 6

/** Already on the page as its own card. */
const SHOWN_ELSEWHERE: ReadonlySet<AttentionSignalType> = new Set(['guillotine_chop_zone'])

/** A signal that is settled on a screen of its own opens that screen, not the league's home. */
const OWN_SCREEN: Partial<Record<AttentionSignalType, { opens: WeekNeed['opens']; path: string }>> = {
  guillotine_tiebreak_due: { opens: 'tiebreak', path: 'guillotine-tiebreak' },
  guillotine_chop_auction: { opens: 'auction', path: 'chop-auction' },
}

function destination(signal: DecisionOsAttentionSignal): Pick<WeekNeed, 'href' | 'opens'> {
  const id = encodeURIComponent(signal.leagueId)
  const screen = OWN_SCREEN[signal.type]
  return screen ? { href: `/league/${id}/${screen.path}`, opens: screen.opens } : { href: `/core?league=${id}`, opens: 'league' }
}

function toneFor(severity: DecisionOsAttentionSignal['severity']): WeekNeed['tone'] {
  if (severity === 'critical' || severity === 'high') return 'urgent'
  if (severity === 'medium') return 'soon'
  return 'info'
}

export function weekNeedsFromSignals(
  signals: readonly DecisionOsAttentionSignal[],
  leagues: ReadonlyArray<{ id: string; name: string | null | undefined }>,
  limit: number = WEEK_NEEDS_LIMIT,
): WeekNeed[] {
  const names = new Map(leagues.map((l) => [l.id, l.name?.trim() || null]))
  const out: WeekNeed[] = []
  const seen = new Set<string>()
  for (const s of sortAttentionSignals(signals)) {
    if (out.length >= limit) break
    if (seen.has(s.id) || SHOWN_ELSEWHERE.has(s.type) || !names.has(s.leagueId)) continue
    seen.add(s.id)
    out.push({
      id: s.id,
      leagueId: s.leagueId,
      leagueName: names.get(s.leagueId) ?? 'League',
      title: s.title,
      detail: s.recommendedAction ?? s.explanation,
      tone: toneFor(s.severity),
      ...destination(s),
    })
  }
  return out
}

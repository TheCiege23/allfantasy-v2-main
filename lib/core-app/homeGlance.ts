import type { Dash34League } from '@/components/core-app/screens/Dashboard34'
import { leagueCardGroups } from '@/lib/core-app/survivorExileRail'
import { leagueEntryHref } from '@/lib/league/leagueEntryHref'
import { parseReason } from '@/lib/core-app/myLeaguesGuide'

/**
 * The /core home at a glance (owner, 2026-12-03, the approved v1 mockup): a headline counting the
 * leagues that need you, ONE button for the first of them, then every league in two lists — "Needs
 * you" and "All set". No cap: the old home's league card stopped at five, so a sixth league with an
 * empty lineup slot was simply not on the page.
 *
 * "Needs you" is the rule the headline's lineup chip and the tab badge already use (urgencyBadges.ts):
 * a starter who cannot play, or a starting slot left empty — plus a draft in progress, which costs a
 * pick when the clock runs out. Nothing softer (a commissioner chore, a quiet bench injury) moves a
 * league out of "All set"; those live one tap away under "Around your leagues".
 *
 * 2026-12-03, later the same day (owner: "Yes, count it"): a QUESTIONABLE starter needs you too, so
 * the home and /leagues count the same thing. It is read off the same 34a chip /leagues reads
 * ("N STARTERS FLAGGED" — dash34 only emits it when no starter is out) and drawn amber: a check,
 * not an alarm.
 *
 * Every number here comes from the summary the home already reads (`dash34.allLeagues`, every league
 * in scope, uncapped). A league you are out of has no lineup to fix, so it is never "needs you".
 */

export type GlanceReason =
  | { kind: 'out'; count: number }
  | { kind: 'empty'; count: number }
  | { kind: 'questionable'; count: number }
  | { kind: 'drafting' }

export type GlanceRow = {
  id: string
  name: string
  platform: string | null
  sport: string | null
  formatLabel: string | null
  imageUrl: string | null
  isCommissioner: boolean
  /** An Exile Island row, drawn under its Survivor league. */
  island: boolean
  href: string
  reasons: GlanceReason[]
  score: { you: number; opponent: number; opponentName: string } | null
  /** Guillotine and elimination only — the home holds no playoff odds. */
  standing: 'alive' | 'chopped' | 'out' | null
}

export type GlanceGroup = { league: GlanceRow; islands: GlanceRow[] }

/** `lineup` = a starter out or an empty slot; `check` = a questionable starter to look at. */
export type GlanceAction = { kind: 'lineup' | 'check' | 'draft'; leagueName: string; href: string }

export type HomeGlance = {
  needs: GlanceGroup[]
  set: GlanceGroup[]
  /** Leagues that need you, islands included — the headline's number. */
  needCount: number
  /** The one button: the first league that needs you. Null when none does. */
  primary: GlanceAction | null
}

function reasonsOf(l: Dash34League): GlanceReason[] {
  if (l.survival?.eliminated) return []
  const out: GlanceReason[] = []
  const hurt = l.hurtStarters ?? 0
  const empty = l.emptyStarters ?? 0
  if (hurt > 0) out.push({ kind: 'out', count: hurt })
  if (empty > 0) out.push({ kind: 'empty', count: empty })
  for (const c of l.chips ?? []) {
    const r = parseReason(c.label)
    if (r?.key === 'startersQuestionable' && r.n > 0) {
      out.push({ kind: 'questionable', count: r.n })
      break
    }
  }
  if (l.priority === 'draft') out.push({ kind: 'drafting' })
  return out
}

function lineupHref(id: string): string {
  return `/core/my-team?league=${encodeURIComponent(id)}`
}

function standingOf(l: Dash34League): GlanceRow['standing'] {
  const s = l.survival
  if (!s) return null
  if (s.eliminated) return s.guillotine ? 'chopped' : 'out'
  return s.guillotine && s.inSeason ? 'alive' : null
}

function rowOf(l: Dash34League, island: boolean): GlanceRow {
  const reasons = reasonsOf(l)
  const lineup = reasons.some((r) => r.kind !== 'drafting')
  return {
    id: l.id,
    name: l.name,
    platform: l.platform ?? null,
    sport: l.sport ?? null,
    formatLabel: l.formatLabel ?? null,
    imageUrl: l.imageUrl ?? null,
    isCommissioner: Boolean(l.isCommissioner),
    island,
    // A lineup to fix goes straight to that lineup; a draft to the league's own action; anything else
    // to the league, the way the old league card linked it.
    href: lineup ? lineupHref(l.id) : reasons.length > 0 ? l.href || leagueEntryHref(l) : leagueEntryHref(l),
    reasons,
    score: l.score ?? null,
    standing: standingOf(l),
  }
}

export function buildHomeGlance(leagues: readonly Dash34League[]): HomeGlance {
  const groups = leagueCardGroups(leagues, leagues, leagues.length).map(({ league, islands }) => ({
    league: rowOf(league, false),
    islands: islands.map((i) => rowOf(i, true)),
  }))
  const needsOf = (g: GlanceGroup) => g.league.reasons.length > 0 || g.islands.some((i) => i.reasons.length > 0)
  const needs = groups.filter(needsOf)
  const set = groups.filter((g) => !needsOf(g))
  const rows = needs.flatMap((g) => [g.league, ...g.islands]).filter((r) => r.reasons.length > 0)
  // The button, in order: a starter out or an empty slot (a certain zero), then a live draft (the clock
  // may pick for you), then a questionable starter (a risk to check).
  const fix = (r: GlanceRow) => r.reasons.some((x) => x.kind === 'out' || x.kind === 'empty')
  const drafting = (r: GlanceRow) => r.reasons.some((x) => x.kind === 'drafting')
  const first = rows.find(fix) ?? rows.find(drafting) ?? rows[0] ?? null
  return {
    needs,
    set,
    needCount: rows.length,
    primary: first
      ? {
          kind: fix(first) ? 'lineup' : drafting(first) ? 'draft' : 'check',
          leagueName: first.name,
          href: first.href,
        }
      : null,
  }
}

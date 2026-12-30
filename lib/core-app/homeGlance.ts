import type { Dash34League } from '@/components/core-app/screens/Dashboard34'
import { leagueCardGroups } from '@/lib/core-app/survivorExileRail'
import { leagueEntryHref } from '@/lib/league/leagueEntryHref'
import { comparePriorities, rowPriority, type Priority } from './managerPriorities'
import { parseReason } from '@/lib/core-app/myLeaguesGuide'
import type { LineupFix } from './lineupFixes'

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
 * The initial numbers come from the league summary (`dash34.allLeagues`, every league
 * in scope, uncapped). Activity reads add offers and waiver runs. Eliminated leagues have no actions.
 */

export type GlanceReason =
  | { kind: 'out'; count: number }
  | { kind: 'empty'; count: number }
  | { kind: 'questionable'; count: number }
  | { kind: 'waiver'; missing: string[] }
  | { kind: 'trade'; count: number; at: number | null }
  | { kind: 'claims'; count: number }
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
  runAt?: number | null
  lineupCheck?: { checkedAt: string; week: number | null }
  kickoff?: string | null
  score: { you: number; opponent: number; opponentName: string } | null
  /** Guillotine and elimination only — the home holds no playoff odds. */
  standing: 'alive' | 'chopped' | 'out' | null
  stage?: Dash34League['stage']
  /** Each spot to change, and the page to change it on (lineupFixes.ts). Only on a row with one. */
  fixes?: LineupFix[]
  fixHref?: string | null
}

export type GlanceGroup = { league: GlanceRow; islands: GlanceRow[] }

/** `lineup` = a starter out or an empty slot; `check` = a questionable starter to look at. */
export type GlanceAction = { kind: Priority['kind']; leagueName: string; href: string }

export type HomeGlance = {
  needs: GlanceGroup[]
  set: GlanceGroup[]
  /** Leagues that need you, islands included — the headline's number. */
  needCount: number
  /** The one button: the first league that needs you. Null when none does. */
  primary: GlanceAction | null
  firstReason?: Priority | null
}

function reasonsOf(l: Dash34League): GlanceReason[] {
  if (l.survival?.eliminated) return []
  if (l.needsWaivers && l.bestBallMissing?.length) {
    return [{ kind: 'waiver', missing: [...l.bestBallMissing] }]
  }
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
  const waiver = reasons.some(r => r.kind === 'waiver')
  const lineup = reasons.some(r => r.kind === 'out' || r.kind === 'empty') ||
    (reasons.some(r => r.kind === 'questionable') && !reasons.some(r => r.kind === 'drafting'))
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
    href: waiver ? '/core/waivers?league=' + encodeURIComponent(l.id)
      : lineup ? lineupHref(l.id) : reasons.length > 0 ? l.href || leagueEntryHref(l) : leagueEntryHref(l),
    ...(l.lineupVerification?.source === 'Sleeper' ? {
      lineupCheck: { checkedAt: l.lineupVerification.checkedAt, week: l.lineupVerification.week },
    } : {}),
    kickoff: l.hurtStarterKickoffAt ?? null,
    reasons,
    score: l.score ?? null,
    standing: standingOf(l),
    ...(l.stage ? { stage: l.stage } : {}),
    ...(l.fixes?.length ? { fixes: l.fixes, fixHref: l.fixHref ?? null } : {}),
  }
}

export function buildHomeGlance(leagues: readonly Dash34League[], nowMs = Date.now()): HomeGlance {
  const groups = leagueCardGroups(leagues, leagues, leagues.length).map(({ league, islands }) => ({
    league: rowOf(league, false),
    islands: islands.map((i) => rowOf(i, true)),
  }))
  return rankGroups(groups, nowMs)
}

export function rankGroups(groups: GlanceGroup[], nowMs: number): HomeGlance {
  const needsOf = (g: GlanceGroup) => g.league.reasons.length > 0 || g.islands.some((i) => i.reasons.length > 0)
  // Keep each Survivor family together, but let a more urgent island set
  // its family's position and be the actual destination of the first action.
  const ranked = groups.flatMap(group => [group.league, ...group.islands]
    .filter(row => row.reasons.length)
    .map(row => ({ group, row, priority: rowPriority(row, nowMs) })))
    .sort((a, b) => comparePriorities(a.priority, b.priority))
  const first = ranked[0]?.row
  return {
    needs: [...new Set(ranked.map(item => item.group))],
    set: groups.filter(group => !needsOf(group)),
    needCount: ranked.length,
    firstReason: ranked[0]?.priority ?? null,
    primary: first
      ? {
          kind: ranked[0].priority.kind,
          leagueName: first.name,
          href: first.href,
        }
      : null,
  }
}

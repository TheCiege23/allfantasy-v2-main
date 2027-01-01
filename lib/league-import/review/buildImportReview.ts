/**
 * Pure builder for the "Review your import" screen. No I/O — the caller passes in what the
 * database said about player matching and about the league AF already holds.
 *
 * ⚠ EVERY WARNING HERE MUST SAY WHAT AF WILL DO, not only what is wrong. A commissioner who reads
 * "unsupported roster slot: IDP_FLEX" learns nothing they can act on; one who reads "AF uses its
 * standard lineup for that spot — change it in League Settings" knows whether to care.
 */

import { diffImportAgainstPrevious } from './importReviewDiff'
import { rookieDraftStateFromPlatform } from '@/lib/dynasty-core/rookieDraftDone'
import { inBothLanguages, type ReviewScoringKind } from '@/lib/i18n/import-review-copy'
import type {
  ImportReview,
  ImportReviewCanonicalInput,
  ImportReviewPlayer,
  ImportReviewPreviewInput,
  ImportReviewSettingRow,
  ImportReviewSlot,
  ImportReviewTeam,
  ImportReviewWarning,
  PreviousImportSnapshot,
} from './types'

interface BuildImportReviewInput {
  platform: string
  preview: ImportReviewPreviewInput
  canonical?: ImportReviewCanonicalInput | null
  /**
   * source player id → matched in AF's player database. `null` means the check did not run
   * (timed out, or the provider has no id bridge); that is reported as "not checked", never as
   * "everything matched".
   */
  playerMatches: Record<string, boolean> | null
  previous?: PreviousImportSnapshot | null
}

/** Team defenses and kickers-by-team are keyed by team code on most platforms; they always "match". */
const TEAM_UNIT_POSITIONS = new Set(['DEF', 'DST', 'D/ST', 'TEAM', 'TQB', 'HC'])

const SLOT_LABELS: Record<string, string> = {
  SUPER_FLEX: 'Superflex',
  SUPERFLEX: 'Superflex',
  FLEX: 'Flex (RB/WR/TE)',
  REC_FLEX: 'Flex (WR/TE)',
  WRRB_FLEX: 'Flex (RB/WR)',
  IDP_FLEX: 'IDP flex',
  BN: 'Bench',
  BE: 'Bench',
  BENCH: 'Bench',
  IR: 'Injured reserve',
  RES: 'Injured reserve',
  TAXI: 'Taxi',
}

function labelRosterSlot(slot: string): string {
  const upper = String(slot).toUpperCase()
  return SLOT_LABELS[upper] ?? upper
}

const PLATFORM_LABELS: Record<string, string> = {
  sleeper: 'Sleeper',
  espn: 'ESPN',
  mfl: 'MyFantasyLeague',
  fantrax: 'Fantrax',
  yahoo: 'Yahoo',
  fleaflicker: 'Fleaflicker',
}

function labelPlatform(platform: string): string {
  return PLATFORM_LABELS[platform.toLowerCase()] ?? platform
}

const LEAGUE_TYPE_LABELS: Record<string, string> = {
  redraft: 'Redraft',
  keeper: 'Keeper',
  dynasty: 'Dynasty',
  best_ball: 'Best Ball',
  guillotine: 'Guillotine',
  salary_cap: 'Salary cap',
  devy: 'Devy',
  c2c: 'Campus to Canton',
  survivor: 'Survivor',
  big_brother: 'Big Brother',
  zombie: 'Zombie',
  tournament: 'Tournament',
}

function resolveImportLeagueType(
  preview: ImportReviewPreviewInput,
  canonical?: ImportReviewCanonicalInput | null,
): { id: string; label: string } {
  const facts = preview.reviewFacts ?? {}
  const concept = (canonical?.inferredConcept ?? '').toLowerCase()
  const raw = (facts.rawLeagueType ?? '').toLowerCase()
  let id = 'redraft'
  if (concept && LEAGUE_TYPE_LABELS[concept]) id = concept
  else if (facts.isDynasty || raw === 'dynasty' || raw === '2') id = 'dynasty'
  else if (facts.isKeeper || raw === 'keeper' || raw === '1') id = 'keeper'
  // Keeper leagues are reported as "dynasty" by several adapters (they share `isDynasty`); the
  // explicit keeper flag is the more specific signal.
  if (id === 'dynasty' && facts.isKeeper && !facts.isDynasty) id = 'keeper'
  return { id, label: LEAGUE_TYPE_LABELS[id] ?? id }
}

function slotFor(id: string, m: ImportReviewPreviewInput['managers'][number]): ImportReviewSlot {
  if (m.reserve?.includes(id)) return 'ir'
  if (m.taxi?.includes(id)) return 'taxi'
  if (m.starters?.includes(id)) return 'starter'
  return 'bench'
}

const SLOT_ORDER: Record<ImportReviewSlot, number> = { starter: 0, bench: 1, ir: 2, taxi: 3 }

function isTeamUnit(position: string | undefined): boolean {
  return TEAM_UNIT_POSITIONS.has(String(position ?? '').toUpperCase())
}

function scoringKind(format: string | null | undefined, ppr: boolean | undefined): ReviewScoringKind {
  const f = String(format ?? '').toLowerCase()
  if (f === 'ppr' || f === 'full_ppr') return 'full'
  if (f === 'half' || f === 'half_ppr' || f === '0.5') return 'half'
  if (f === 'standard' || f === 'std' || f === 'non_ppr') return 'standard'
  if (f === 'points') return 'points'
  if (f.includes('cat') || f === 'roto') return 'categories'
  if (ppr === true) return 'ppr'
  if (ppr === false) return 'standard'
  return 'unknown'
}

/**
 * One entry per seat. ESPN, Yahoo, MFL and Fantrax store `SLOT:COUNT` pairs ("RB:2"); counting those
 * raw showed a lineup as "RB:2 × 1" and an ESPN roster as 9 spots instead of 17.
 */
function seats(positions: string[]): string[] {
  return positions.flatMap((p) => {
    const m = /^(.+):(\d+)$/.exec(String(p).trim())
    return m ? Array.from({ length: Number(m[2]) }, () => m[1]!) : [String(p)]
  })
}

function countSlots(positions: string[]): Array<{ slot: string; count: number }> {
  const counts = new Map<string, number>()
  for (const p of seats(positions)) {
    const label = labelRosterSlot(p)
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return [...counts.entries()].map(([slot, count]) => ({ slot, count }))
}

/** Roster spots that hold active players (everything except IR and taxi). */
function activeRosterSpots(positions: string[]): number {
  return seats(positions).filter((p) => !['IR', 'RES', 'TAXI'].includes(String(p).toUpperCase())).length
}

export function buildImportReview(input: BuildImportReviewInput): ImportReview {
  const { preview, canonical, playerMatches, previous } = input
  const facts = preview.reviewFacts ?? {}
  const platformLabel = labelPlatform(input.platform)
  const leagueType = resolveImportLeagueType(preview, canonical)
  const orphanIds = new Set(facts.orphanTeamIds ?? [])
  const failedIds = new Set(facts.failedRosterTeamIds ?? [])
  const warnings: ImportReviewWarning[] = []

  // ── Teams and rosters ────────────────────────────────────────────────────────────────────
  const teams: ImportReviewTeam[] = preview.managers.map((m) => {
    const owner = (m.displayName || m.username || '').trim()
    const ownerMissing = !owner || orphanIds.has(m.rosterId)
    const players: ImportReviewPlayer[] = (m.players ?? []).map((id) => {
      const info = preview.playerMap[id]
      const position = info?.position ?? ''
      let matched: boolean | null = null
      if (playerMatches) matched = isTeamUnit(position) ? true : playerMatches[id] === true
      return {
        id,
        ...(info?.name?.trim() ? { name: info.name.trim() } : inBothLanguages((w) => ({ name: w.unknownPlayer(id) }))),
        position,
        team: info?.team ?? '',
        slot: slotFor(id, m),
        matched,
      }
    })
    players.sort((a, b) => SLOT_ORDER[a.slot] - SLOT_ORDER[b.slot] || a.position.localeCompare(b.position))
    return {
      teamId: m.rosterId,
      teamName: (m.teamName || '').trim(),
      ownerName: ownerMissing ? '' : owner,
      ownerMissing,
      rosterCount: players.length,
      players,
      rosterFetchFailed: failedIds.has(m.rosterId),
    }
  })

  const declared = Number(preview.league.teamCount) || 0
  if (teams.length === 0) {
    warnings.push({
      code: 'no_teams',
      severity: 'blocking',
      ...inBothLanguages((w) => w.noTeams(platformLabel)),
    })
  } else if (declared > 0 && teams.length < declared) {
    warnings.push({
      code: 'fewer_teams_than_declared',
      severity: 'warning',
      ...inBothLanguages((w) => w.fewerTeams(teams.length, declared, platformLabel)),
      count: declared - teams.length,
    })
  }

  for (const t of teams) {
    if (t.ownerMissing) {
      warnings.push({
        code: 'team_no_owner',
        severity: 'warning',
        ...inBothLanguages((w) => w.noOwner(t.teamName)),
        fix: 'owner',
        teamId: t.teamId,
      })
    }
    if (!t.teamName) {
      warnings.push({
        code: 'team_name_missing',
        severity: 'info',
        ...inBothLanguages((w) => w.noTeamName()),
        fix: 'team_name',
        teamId: t.teamId,
      })
    }
    if (t.rosterFetchFailed) {
      warnings.push({
        code: 'roster_fetch_failed',
        severity: 'warning',
        ...inBothLanguages((w) => w.rosterNotRead(t.teamName, platformLabel)),
        teamId: t.teamId,
      })
    }
  }

  // Roster size: compare against the league's own active roster size.
  const expected =
    (typeof facts.rosterSize === 'number' && facts.rosterSize > 0 ? facts.rosterSize : null) ??
    (preview.rosterPositions.length > 0 ? activeRosterSpots(preview.rosterPositions) : null)
  if (expected) {
    const short: string[] = []
    for (const t of teams) {
      if (t.rosterFetchFailed) continue
      const active = t.players.filter((p) => p.slot !== 'ir' && p.slot !== 'taxi').length
      if (active > expected) {
        warnings.push({
          code: 'roster_size_mismatch',
          severity: 'warning',
          ...inBothLanguages((w) => w.rosterOver(t.teamName || t.ownerName, active, expected)),
          teamId: t.teamId,
          count: active - expected,
        })
      } else if (active < expected && preview.draftPickCount > 0) {
        // Never a raw source id: "2 has fewer than 4 players" reads as a number, not a team.
        short.push(t.teamName || t.ownerName)
      }
    }
    if (short.length > 0) {
      warnings.push({
        code: 'roster_size_mismatch',
        severity: 'info',
        ...inBothLanguages((w) => w.rosterOpen(short.length, short.slice(0, 4), short.length - 4, expected)),
        count: short.length,
      })
    }
  }

  // ── Player matching ──────────────────────────────────────────────────────────────────────
  const allPlayers = teams.flatMap((t) => t.players)
  const checkable = allPlayers.filter((p) => !isTeamUnit(p.position))
  const unmatched = playerMatches ? checkable.filter((p) => p.matched === false) : []
  if (!playerMatches && checkable.length > 0) {
    warnings.push({
      code: 'player_matching_unchecked',
      severity: 'info',
      ...inBothLanguages((w) => w.matchingUnchecked()),
    })
  } else if (unmatched.length > 0) {
    warnings.push({
      code: 'players_unmatched',
      severity: 'warning',
      ...inBothLanguages((w) => w.playersUnmatched(unmatched.length)),
      fix: 'player_match',
      playerIds: [...new Set(unmatched.map((p) => p.id))],
      count: unmatched.length,
    })
  }

  // ── Unsupported settings ─────────────────────────────────────────────────────────────────
  const formatLabel = preview.formatSummary?.detectedFormat ?? leagueType.label
  const unsupportedSlots = [...new Set((preview.formatSummary?.unsupportedPositions ?? []).map(labelRosterSlot))]
  if (unsupportedSlots.length > 0) {
    warnings.push({
      code: 'unsupported_roster_slots',
      severity: 'warning',
      ...inBothLanguages((w, term) => w.unsupportedSlots(unsupportedSlots.map(term), term(formatLabel))),
    })
  }
  for (const w of canonical?.warnings ?? []) {
    if (w.code === 'concept_unmapped') {
      const concept = String(w.metadata?.rawConcept ?? '')
      warnings.push({
        code: 'unsupported_concept',
        severity: 'warning',
        ...inBothLanguages((words) => words.unsupportedConcept(concept)),
      })
    } else if (w.code === 'specialty_partial') {
      warnings.push({
        code: 'specialty_format_partial',
        severity: 'info',
        ...inBothLanguages((words, term) => words.specialtyPartial(term(leagueType.label), platformLabel)),
      })
    } else if (w.code === 'scoring_preset_inferred') {
      warnings.push({
        code: 'scoring_preset_assumed',
        severity: 'warning',
        ...inBothLanguages((words) => words.scoringAssumed()),
      })
    } else if (w.code === 'scoring_rule_collision') {
      const keys = Array.isArray(w.metadata?.statKeys) ? (w.metadata?.statKeys as string[]) : []
      warnings.push({
        code: 'scoring_rule_collision',
        severity: 'warning',
        ...inBothLanguages((words) => words.scoringCollision(keys)),
      })
    }
  }

  // ── Settings summaries ───────────────────────────────────────────────────────────────────
  const { scoringRuleCount, regularSeasonLength, playoffStartWeek, tradeDeadlineWeek, tradedPickCount } = facts
  const scoring: ImportReviewSettingRow[] = [
    inBothLanguages((w, term) => ({ label: w.format, value: term(formatLabel) })),
    inBothLanguages((w) => ({ label: w.pointsPerCatch, value: w.scoring[scoringKind(facts.scoringFormat, preview.league.settings?.ppr)] })),
    inBothLanguages((w) => ({ label: w.superflex, value: w.yesNo(preview.league.settings?.superflex) })),
    inBothLanguages((w) => ({ label: w.tePremium, value: w.yesNo(preview.league.settings?.tep) })),
  ]
  if (typeof scoringRuleCount === 'number') {
    scoring.push(
      inBothLanguages((w) => ({ label: w.scoringRules, value: scoringRuleCount > 0 ? String(scoringRuleCount) : w.noScoringRules })),
    )
  }

  const schedule: ImportReviewSettingRow[] = []
  if (regularSeasonLength) schedule.push(inBothLanguages((w) => ({ label: w.regularSeason, value: w.weeks(regularSeasonLength) })))
  schedule.push(inBothLanguages((w) => ({ label: w.matchupWeeks, value: preview.matchupWeeks > 0 ? String(preview.matchupWeeks) : w.noneYet })))
  const playoffTeams = facts.playoffTeamCount ?? preview.league.playoffTeams
  schedule.push(inBothLanguages((w) => ({ label: w.playoffTeams, value: playoffTeams ? String(playoffTeams) : w.playoffTeamsUnknown })))
  if (playoffStartWeek) schedule.push(inBothLanguages((w) => ({ label: w.playoffsStart, value: w.week(playoffStartWeek) })))
  if (tradeDeadlineWeek) schedule.push(inBothLanguages((w) => ({ label: w.tradeDeadline, value: w.week(tradeDeadlineWeek) })))

  const draft: ImportReviewSettingRow[] = [
    inBothLanguages((w) => ({ label: w.draftPicks, value: preview.draftPickCount > 0 ? String(preview.draftPickCount) : w.none })),
  ]
  if (typeof tradedPickCount === 'number' && tradedPickCount > 0) {
    draft.push(inBothLanguages((w) => ({ label: w.tradedPicks, value: String(tradedPickCount) })))
  }
  if (leagueType.id === 'keeper' || facts.isKeeper) {
    draft.push(inBothLanguages((w) => ({ label: w.keepersPerTeam, value: facts.maxKeepers ? String(facts.maxKeepers) : w.keepersUnknown })))
  }
  if (facts.waiverType) {
    const waiverType = String(facts.waiverType)
    const faab = waiverType.toLowerCase().includes('faab') || (facts.faabBudget ?? 0) > 0
    draft.push(inBothLanguages((w) => ({ label: w.waivers, value: faab ? w.faab(facts.faabBudget) : w.waiverType(waiverType) })))
  }
  if (facts.taxiSlots) draft.push(inBothLanguages((w) => ({ label: w.taxiSpots, value: String(facts.taxiSlots) })))

  const notImported = (preview.dataQuality?.coverageSummary ?? [])
    .filter((c) => c.state === 'partial' || c.state === 'missing')
    .map((c) => ({ key: c.key, label: c.label, state: c.state as 'partial' | 'missing' }))

  const severityRank = { blocking: 0, warning: 1, info: 2 } as const
  warnings.sort((a, b) => severityRank[a.severity] - severityRank[b.severity])

  return {
    version: 1,
    league: {
      name: preview.league.name,
      platform: platformLabel,
      sport: preview.league.sport,
      season: preview.league.season,
      leagueType: leagueType.id,
      leagueTypeLabel: leagueType.label,
      rookieDraftFromPlatform: rookieDraftStateFromPlatform(input.platform, facts.providerStatus),
      declaredTeamCount: declared,
      importedTeamCount: teams.length,
      rosterSize: expected,
    },
    teams,
    scoring,
    rosterSlots: countSlots(preview.rosterPositions),
    schedule,
    draft,
    notImported,
    warnings,
    playerMatching: {
      checked: playerMatches !== null,
      total: checkable.length,
      matched: playerMatches ? checkable.length - unmatched.length : 0,
      unmatched: unmatched.length,
    },
    changes: previous ? diffImportAgainstPrevious(preview, previous) : null,
  }
}

/** True when nothing on the screen stops the commissioner from confirming. */
export function importReviewHasBlockingIssues(review: ImportReview): boolean {
  return review.warnings.some((w) => w.severity === 'blocking')
}

/**
 * Warnings that still apply once the commissioner's in-place fixes are counted. Used by the
 * review screen to show "2 of 5 fixed" and by analytics for "warnings fixed".
 */
export function resolveOutstandingWarnings(
  review: ImportReview,
  edits: { teamNames?: Record<string, string>; ownerNames?: Record<string, string>; playerMatches?: Record<string, unknown> },
): ImportReviewWarning[] {
  return review.warnings.filter((w) => {
    if (w.fix === 'owner' && w.teamId) return !edits.ownerNames?.[w.teamId]?.trim()
    if (w.fix === 'team_name' && w.teamId) return !edits.teamNames?.[w.teamId]?.trim()
    if (w.fix === 'player_match' && w.playerIds) {
      return w.playerIds.some((id) => !edits.playerMatches?.[id])
    }
    return true
  })
}

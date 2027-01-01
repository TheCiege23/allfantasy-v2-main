/**
 * "What changed since the last import" — compares the league AF holds now with what the
 * platform just sent, so a re-import or sync shows its effect instead of silently overwriting.
 *
 * Teams are keyed on the SOURCE team id (`LeagueTeam.externalId` / roster `source_team_id`), which
 * is stable across seasons on every provider we import; names are not.
 */

import { inBothLanguages } from '@/lib/i18n/import-review-copy'
import type {
  ImportReviewChange,
  ImportReviewChanges,
  ImportReviewPreviewInput,
  PreviousImportSnapshot,
} from './types'

/** Keep the list readable; the headline counts stay exact. */
const MAX_PLAYER_CHANGES = 60

function sameList(a: string[] = [], b: string[] = []): boolean {
  if (a.length !== b.length) return false
  const sa = [...a].map((s) => String(s).toUpperCase()).sort()
  const sb = [...b].map((s) => String(s).toUpperCase()).sort()
  return sa.every((v, i) => v === sb[i])
}

export function diffImportAgainstPrevious(
  next: ImportReviewPreviewInput,
  previous: PreviousImportSnapshot,
): ImportReviewChanges {
  const items: ImportReviewChange[] = []
  const facts = next.reviewFacts ?? {}

  // ── Settings ────────────────────────────────────────────────────────────────────────────
  const settingChecks: Array<['leagueSize' | 'scoringType' | 'playoffTeams' | 'regularSeasonWeeks' | 'dynasty', unknown, unknown]> = [
    ['leagueSize', previous.settings.teamCount, next.league.teamCount],
    ['scoringType', previous.settings.scoringFormat, facts.leagueScoring],
    ['playoffTeams', previous.settings.playoffTeamCount, facts.playoffTeamCount ?? next.league.playoffTeams],
    ['regularSeasonWeeks', previous.settings.regularSeasonLength, facts.regularSeasonLength],
    ['dynasty', previous.settings.isDynasty, facts.isDynasty],
  ]
  for (const [label, before, after] of settingChecks) {
    // A value the new payload does not carry is "not reported", not "removed".
    if (after === undefined || after === null) continue
    if (before === undefined || before === null) continue
    if (String(before).toLowerCase() !== String(after).toLowerCase()) {
      items.push({
        kind: 'changed',
        scope: 'setting',
        ...inBothLanguages((w) => ({ label: w[label], detail: `${w.settingValue(before)} → ${w.settingValue(after)}` })),
      })
    }
  }
  const spotsBefore = previous.settings.rosterPositions
  if (spotsBefore && next.rosterPositions.length > 0 && !sameList(spotsBefore, next.rosterPositions)) {
    items.push({
      kind: 'changed',
      scope: 'setting',
      ...inBothLanguages((w) => ({ label: w.lineupSpots, detail: w.spots(spotsBefore.length, next.rosterPositions.length) })),
    })
  }
  const settingsChanged = items.length

  // ── Teams ───────────────────────────────────────────────────────────────────────────────
  const prevTeams = new Map(previous.teams.map((t) => [t.teamId, t]))
  const nextTeams = new Map(next.managers.map((m) => [m.rosterId, m]))
  let teamsChanged = 0
  for (const m of next.managers) {
    const before = prevTeams.get(m.rosterId)
    const name = m.teamName || m.displayName || m.rosterId
    if (!before) {
      items.push({ kind: 'added', scope: 'team', label: name, ...inBothLanguages((w) => ({ detail: w.newTeam })) })
      teamsChanged++
      continue
    }
    if (before.teamName && m.teamName && before.teamName !== m.teamName) {
      items.push({ kind: 'changed', scope: 'team', label: name, ...inBothLanguages((w) => ({ detail: w.renamedFrom(before.teamName) })) })
      teamsChanged++
    }
    const ownerNow = m.displayName || m.username || ''
    if (before.ownerName && ownerNow && before.ownerName !== ownerNow) {
      items.push({ kind: 'changed', scope: 'team', label: name, ...inBothLanguages((w) => ({ detail: w.ownerChanged(before.ownerName, ownerNow) })) })
      teamsChanged++
    }
  }
  for (const t of previous.teams) {
    if (!nextTeams.has(t.teamId)) {
      items.push({ kind: 'removed', scope: 'team', label: t.teamName || t.ownerName || t.teamId, ...inBothLanguages((w) => ({ detail: w.teamGone })) })
      teamsChanged++
    }
  }

  // ── Players ─────────────────────────────────────────────────────────────────────────────
  let playersAdded = 0
  let playersRemoved = 0
  const playerItems: ImportReviewChange[] = []
  const move = (id: string, detail: 'addedTo' | 'droppedFrom', team: string) => {
    const name = next.playerMap[id]?.name ?? previous.playerNames?.[id]
    return inBothLanguages((w) => ({ label: name ?? w.player(id), detail: w[detail](team) }))
  }
  for (const m of next.managers) {
    const prevRoster = previous.rosters[m.rosterId]
    if (!prevRoster) continue // a brand-new team is already reported above
    const before = new Set(prevRoster)
    const after = new Set(m.players ?? [])
    const teamLabel = m.teamName || m.displayName || m.rosterId
    for (const id of after) {
      if (!before.has(id)) {
        playersAdded++
        playerItems.push({ kind: 'added', scope: 'player', ...move(id, 'addedTo', teamLabel) })
      }
    }
    for (const id of before) {
      if (!after.has(id)) {
        playersRemoved++
        playerItems.push({ kind: 'removed', scope: 'player', ...move(id, 'droppedFrom', teamLabel) })
      }
    }
  }
  items.push(...playerItems.slice(0, MAX_PLAYER_CHANGES))

  return {
    lastImportedAt: previous.lastImportedAt,
    items,
    playersAdded,
    playersRemoved,
    settingsChanged,
    teamsChanged,
  }
}

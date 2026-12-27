'use client'

import { useMessages } from '@/components/i18n/useMessages'
import type { LeagueListFact } from '@/lib/core-app/leagueListRank'
import { leagueSportIcon, leagueSportLabel } from '@/lib/core-app/leagueSports'
import type { LeagueView } from '@/lib/core-app/leagueView'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import { FAVORITES_SECTION, NEEDS_SECTION, RANK_SECTIONS, type RankSection } from '@/lib/core-app/railArrange'

/**
 * What every league list says about the playoff order: a section's name, the line on a row, and the
 * choice between that order and your own. The list on /core, its dropdown and the two lists inside a
 * league all draw these, so none of them can word or order it differently.
 */

type Messages = (typeof railRowMessages)['en']

const RANK_ICON: Record<RankSection, string> = { hunt: '🏆', place: '🏅', picks: '📋', keepers: '🔒', redraft: '🔄' }
const isRankSection = (key: string | null): key is RankSection =>
  key != null && (Object.values(RANK_SECTIONS) as string[]).includes(key)

/**
 * A section's full name (`name`), what the open list prints (`label`), the word that fits the 42px collapsed
 * list (`short`), and its mark. "Needs you" draws its own mark.
 */
export function leagueSectionHeading(key: string | null, msg: Messages): { name: string; label: string; short: string; icon: string } {
  if (key === NEEDS_SECTION) return { name: msg.needsHeading, label: msg.needsShort, short: msg.needsShort, icon: '' }
  if (key === FAVORITES_SECTION) return { name: msg.favoritesHeading, label: msg.favoritesShort, short: msg.favoritesShort, icon: '★' }
  if (isRankSection(key)) return { name: msg.rankHeading(key), label: msg.rankHeading(key), short: msg.rankShort(key), icon: RANK_ICON[key] }
  const short = leagueSportLabel(key, { short: true })
  return { name: leagueSportLabel(key), label: short, short, icon: leagueSportIcon(key) }
}

/** One sport on its own needs no heading. A block that says WHY its leagues are together always has one. */
export function sectionIsHeaded(key: string | null, sectionCount: number): boolean {
  return sectionCount > 1 || key === NEEDS_SECTION || key === FAVORITES_SECTION || isRankSection(key)
}

export function leagueFactText(fact: LeagueListFact, msg: Messages): string {
  switch (fact.kind) {
    case 'title': return msg.factTitle(fact.pct)
    case 'wins': return msg.factWins(fact.wins)
    case 'alive': return msg.factAlive(fact.alive)
    case 'first': return msg.factFirst(fact.behind, fact.tied)
    case 'playoffs': return msg.factPlayoffs(fact.pct)
    case 'place': return fact.final ? msg.factFinished(fact.best) : msg.factPlace(fact.best, fact.worst)
    case 'pick': return msg.factPick(fact.season, fact.round, fact.slot)
    case 'no-picks': return msg.factNoPicks(fact.season)
    case 'missed': return msg.factMissed
    case 'keeper': return msg.factKeeper
  }
}

/** The line itself, in the slot the playoff-position line takes, so a row never carries two. */
export function LeagueFactLabel({ fact }: { fact: LeagueListFact }) {
  const msg = useMessages(railRowMessages)
  return <span className="af-playoff-position" data-fact={fact.kind}>{leagueFactText(fact, msg)}</span>
}

/**
 * Drawn only while there is a playoff order to choose: with no playoffs on, the list is already yours. A menu
 * beside the "Playoffs" one rather than a row of its own, so it does not push the first league down the screen.
 */
export function LeagueOrderSelect({ order, update }: { order: LeagueView['order']; update: (patch: Partial<LeagueView>) => void }) {
  const msg = useMessages(railRowMessages)
  return (
    <label className="af-playoff-filter" data-testid="league-order">
      <span aria-hidden="true">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M3.5 10V2M1 4.5 3.5 2 6 4.5M8.5 2v8M6 7.5 8.5 10 11 7.5" />
        </svg>
        {order === 'mine' ? msg.orderMine : msg.orderPlayoffs}
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
          <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </span>
      <select aria-label={msg.orderGroup} value={order} onChange={(e) => update({ order: e.target.value === 'mine' ? 'mine' : 'playoffs' })}>
        <option value="playoffs">{msg.orderPlayoffs}</option>
        <option value="mine">{msg.orderMine}</option>
      </select>
    </label>
  )
}

import { messagesFor } from '@/lib/i18n/messages'
import { rankShareCardMessages } from '@/lib/core-app/messages/rankShareCard'
import { pct1, platformLabel, round1, type BoardKey, type ManagerScore, type RankingFilters } from '@/lib/core-app/rankingsEngine'

/**
 * The words on the Rankings share image that depend on the numbers, in the reader's language.
 *
 * ⚠ THE FIGURES ARE THE ENGINE'S, FORMATTED THE ENGINE'S WAY. Only the words around them change with
 * the language, so the same rank never reads as a different number on a Spanish card.
 */

const oneDecimal = (n: number) => round1(n).toFixed(1)

export function rankCardBoard(board: BoardKey, language: string): { label: string; metric: string } {
  const m = messagesFor(rankShareCardMessages, language)
  return { label: m[`board_${board}`], metric: m[`metric_${board}`] }
}

export type RankCardPart = { label: string; points: number; value: string; credit: number | null; available: boolean }

export function rankCardParts(score: ManagerScore, language: string): RankCardPart[] {
  const m = messagesFor(rankShareCardMessages, language)
  const t = score.totals
  return score.components.map((c) => {
    let value = c.short
    if (c.key === 'winRate' && t.adjWinRate != null) value = m.value_winRate(pct1(t.adjWinRate))
    else if (c.key === 'scoring' && t.scoringIndex != null) value = m.value_scoring(oneDecimal(t.scoringIndex))
    else if (c.key === 'titles' && t.titleRatio != null) value = m.value_titles(t.titles, oneDecimal(t.expectedTitles))
    else if (c.key === 'playoffs' && t.playoffRatio != null) value = m.value_playoffs(t.playoffs, oneDecimal(t.expectedPlayoffs))
    return { label: m[`part_${c.key}`], points: c.points, value, credit: c.credit, available: c.available }
  })
}

/**
 * What the card was narrowed to: the picked league, then the other filters. `league` is the filter's own
 * label, "<name> · <platform>", so its only word to translate is the stand-in for a missing name.
 */
export function rankCardFilters(f: RankingFilters, league: string | null, language: string): string {
  const m = messagesFor(rankShareCardMessages, language)
  const nameless = `${rankShareCardMessages.en.unnamedLeague} · `
  const parts: string[] = []
  if (league) parts.push(league.startsWith(nameless) ? `${m.unnamedLeague} · ${league.slice(nameless.length)}` : league)
  if (f.sport) parts.push(f.sport)
  if (f.platform) parts.push(platformLabel(f.platform))
  if (f.type) parts.push(m[`type_${f.type}`])
  if (f.format) parts.push(m[`format_${f.format}`])
  if (f.season != null) parts.push(String(f.season))
  return parts.length ? parts.join(' · ') : m.allLeagues
}

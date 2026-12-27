import { messagesFor, translateKnown } from '@/lib/i18n/messages'
import { rankingsScoreMessages } from '@/lib/core-app/messages/rankingsScore'
import {
  BOARD_META,
  PLAYOFF_RATIO_SPAN,
  SCORING_COHORT_MIN,
  SCORING_INDEX_CEILING,
  SCORING_INDEX_FLOOR,
  TITLE_RATIO_SPAN,
  WIN_RATE_CEILING,
  WIN_RATE_FLOOR,
  WIN_RATE_PRIOR_GAMES,
  pct1,
  round1,
  type BoardKey,
  type ManagerScore,
} from '@/lib/core-app/rankingsEngine'

/**
 * The parts of an AF manager score in the reader's language.
 *
 * ⚠ WRITTEN FROM THE SCORE'S OWN NUMBERS, NOT BY TRANSLATING ITS SENTENCES. Scores are worked out once
 * for the whole community and cached, so the engine cannot know who is reading; the counts each sentence
 * rests on travel with the score (`counts`) and are put into words here. English returns the engine's
 * own text untouched.
 */
export type ScorePart = ManagerScore['components'][number]

const oneDecimal = (v: number) => round1(v).toFixed(1)

export function scoreParts(score: ManagerScore, language: string): ScorePart[] {
  const m = messagesFor(rankingsScoreMessages, language)
  if (m === rankingsScoreMessages.en) return score.components
  const t = score.totals
  const c = score.counts
  return score.components.map((part) => {
    switch (part.key) {
      case 'winRate':
        return {
          ...part,
          label: m.winRate_label,
          value: t.winRate == null || t.adjWinRate == null ? '—' : m.winRate_value(pct1(t.winRate), pct1(t.adjWinRate)),
          short: t.adjWinRate == null ? '—' : m.winRate_short(pct1(t.adjWinRate)),
          basis: m.winRate_basis(score.sample.games, c.matchupSeasons),
          explain: m.winRate_explain(WIN_RATE_PRIOR_GAMES, pct1(WIN_RATE_FLOOR), pct1(WIN_RATE_CEILING)),
        }
      case 'scoring': {
        const value = t.scoringIndex == null ? '—' : m.scoring_value(oneDecimal(t.scoringIndex))
        return {
          ...part,
          label: m.scoring_label,
          value,
          short: value,
          basis: m.scoring_basis(t.pricedGames),
          explain: m.scoring_explain(SCORING_COHORT_MIN, SCORING_INDEX_FLOOR, SCORING_INDEX_CEILING),
        }
      }
      case 'titles':
        return {
          ...part,
          label: m.titles_label,
          value: t.titleRatio == null ? '—' : m.titles_value(t.titles, oneDecimal(t.expectedTitles)),
          short: t.titleRatio == null ? '—' : m.titles_short(t.titles, oneDecimal(t.expectedTitles)),
          basis: m.titles_basis(c.decidedSeasons),
          explain: m.titles_explain(TITLE_RATIO_SPAN),
        }
      case 'playoffs':
        return {
          ...part,
          label: m.playoffs_label,
          value: t.playoffRatio == null ? '—' : m.playoffs_value(t.playoffs, oneDecimal(t.expectedPlayoffs)),
          short: t.playoffRatio == null ? '—' : m.playoffs_short(t.playoffs, oneDecimal(t.expectedPlayoffs)),
          basis: m.playoffs_basis(c.cutSeasons),
          explain: m.playoffs_explain(PLAYOFF_RATIO_SPAN),
        }
      case 'survival':
        return {
          ...part,
          label: m.survival_label,
          value: part.credit == null ? '—' : m.survival_value(pct1(part.credit)),
          short: part.credit == null ? '—' : pct1(part.credit),
          basis: m.survival_basis(c.survivalSeasons),
          explain: m.survival_explain,
        }
    }
  })
}

/** Why a leaderboard has nothing to show yet, or null when it can be shown. */
export function boardUnavailable(board: BoardKey, language: string): string | null {
  const why = BOARD_META[board].unavailable
  return why == null ? null : translateKnown(rankingsScoreMessages, why, language)
}

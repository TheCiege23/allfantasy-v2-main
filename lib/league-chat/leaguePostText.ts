import { commissionerNoteInSpanish } from '@/lib/commissioner/commissionerNote'
import { kothPostInSpanish } from '@/lib/king-of-the-hill/announcement'
import { chimmyMomentKindOf } from '@/lib/league-chat/chimmyIdentity'
import { playoffStoryInSpanish, seasonRecapInSpanish, weeklyPostInSpanish } from '@/lib/league-chat/chimmyStoryText'
import { tradePostInSpanish } from '@/lib/league-chat/tradePostText'
import { rookieLotteryPostInSpanish } from '@/lib/rookie-order/rookieLotteryPosts'

/** Chimmy's longer posts, by what the server says the row is. */
const STORIES: Record<string, ((body: string) => string) | undefined> = {
  weekly_awards: weeklyPostInSpanish,
  season_recap: seasonRecapInSpanish,
  playoff_story: playoffStoryInSpanish,
}

/**
 * The words to show a reader. A league chat row is stored once, in English, for the whole league; the
 * posts the app itself wrote are turned into Spanish for each Spanish reader. They are told apart by
 * what the server wrote on the row, so nothing a member typed is ever touched.
 */
export function leaguePostText(body: string, metadata: unknown, language: string | null | undefined): string {
  if (language !== 'es' || !metadata || typeof metadata !== 'object') return body
  const meta = metadata as Record<string, unknown>
  if (typeof meta.rookieLotterySeason === 'number') return rookieLotteryPostInSpanish(body) ?? body
  // These two flags, not `contentType`: a member's own message may carry a `contentType`.
  if (meta.kothCrown === true || meta.kothChampion === true) return kothPostInSpanish(body) ?? body
  const kind = chimmyMomentKindOf(meta)
  if (kind === 'trade') return tradePostInSpanish(body, meta.tradeCard) ?? body
  const story = kind && STORIES[kind]
  if (story) return story(body)
  return commissionerNoteInSpanish(body, meta) ?? body
}

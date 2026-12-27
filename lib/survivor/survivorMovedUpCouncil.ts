import { readSurvivorFinaleSettings, ballotsDueAt } from './survivorFinaleSettings'
import { governanceLang } from './survivorGovernanceCopy'

/**
 * Telling a league that a vote is due sooner than its usual day (survivorCeremonySchedule.ts,
 * `councilVoteDeadline`). One line in league chat for everyone, and one alert to the managers at that
 * council who have not voted. Neither names who is at the council or how anyone voted.
 */

const EASTERN = 'America/New_York'

function easternParts(at: Date, locale: string) {
  const part = (options: Intl.DateTimeFormatOptions) => at.toLocaleString(locale, { timeZone: EASTERN, ...options })
  return {
    weekday: part({ weekday: 'long' }),
    date: part({ weekday: 'long', month: 'long', day: 'numeric' }),
    time: part({ hour: 'numeric', minute: '2-digit' }),
  }
}

/** The words, in the league's language. `due` and `usualDue` are when ballots are due, not the ceremony. */
export function movedUpCouncilCopy(language: string | null | undefined, input: { week: number; due: Date; usualDue: Date }): { chat: string; title: string; body: string } {
  if (governanceLang(language) === 'es') {
    const due = easternParts(input.due, 'es-ES')
    const usual = easternParts(input.usualDue, 'es-ES').weekday
    const when = `${due.date} a las ${due.time} ET`
    return {
      chat: `El Consejo Tribal de la semana ${input.week} está abierto. Los votos vencen el ${when}, no el ${usual} de siempre, para que la temporada siga el ritmo de los partidos.`,
      title: 'Tu voto vence antes',
      body: `Consejo Tribal de la semana ${input.week}: vota antes del ${when}, no el ${usual} de siempre.`,
    }
  }
  const due = easternParts(input.due, 'en-US')
  const usual = easternParts(input.usualDue, 'en-US').weekday
  const when = `${due.date} at ${due.time} ET`
  return {
    chat: `Week ${input.week} Tribal Council is open. Votes are due ${when}, not the usual ${usual}, so the season keeps up with the games.`,
    title: 'Your vote is due sooner',
    body: `Week ${input.week} Tribal Council: vote by ${when}, not the usual ${usual}.`,
  }
}

/** Best-effort: the council is already open, so a failed message must never stop the season. */
export async function announceMovedUpCouncil(
  leagueId: string,
  input: { councilId: string; week: number; deadline: Date; usual: Date; language?: string | null; settings: unknown },
): Promise<void> {
  try {
    const raw = input.settings && typeof input.settings === 'object' && !Array.isArray(input.settings) ? input.settings as Record<string, unknown> : {}
    const hoursBefore = readSurvivorFinaleSettings(raw).votesDueHoursBeforeCeremony
    const copy = movedUpCouncilCopy(input.language, { week: input.week, due: ballotsDueAt(input.deadline, hoursBefore), usualDue: ballotsDueAt(input.usual, hoursBefore) })
    const [{ postSystemLine }, { enqueueNotification }] = await Promise.all([import('./leagueChatPoster'), import('./notificationEngine')])
    await Promise.all([
      postSystemLine(leagueId, copy.chat, `survivor-council-moved-up:${input.councilId}`, { type: 'council_moved_up', week: input.week, dueAt: ballotsDueAt(input.deadline, hoursBefore).toISOString() }),
      enqueueNotification(leagueId, 'council_moved_up', {
        recipientRole: 'active',
        title: copy.title,
        body: copy.body,
        deepLinkPath: `/survivor/${encodeURIComponent(leagueId)}/tribal`,
        urgency: 'high',
        isSpoilerSafe: true,
      }),
    ])
  } catch (error) {
    console.warn('[survivor] moved-up council was not announced', error instanceof Error ? error.message : error)
  }
}

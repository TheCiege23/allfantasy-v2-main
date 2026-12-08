import { formatInTimeZone } from 'date-fns-tz'
import type { LiveScoreRow } from '@/lib/sports-live-scores-service'

const EASTERN = 'America/New_York'
const STALE_AFTER_MS = 5 * 60_000

const SLOTS = [
  { label: 'Monday Night Football', day: 1, afterHour: 17, pattern: /\b(?:m\.?n\.?f|monday night football)\b/i },
  { label: 'Sunday Night Football', day: 0, afterHour: 19, pattern: /\b(?:s\.?n\.?f|sunday night football)\b/i },
  { label: 'Thursday Night Football', day: 4, afterHour: 19, pattern: /\b(?:t\.?n\.?f|thursday night football)\b/i },
] as const

export function hasNflPrimetimeName(message: string): boolean {
  return SLOTS.some((slot) => slot.pattern.test(message))
}

const GAME_QUESTION = /\b(?:scores?|scoring|winning|leading|wins?|kickoff|kick\s+off|who\s+plays|who(?:'s|\s+is)\s+playing|what\s+time|when|how(?:'s|\s+is)\b[^?]*\bgames?|games?\s+tonight|marcador|resultado|ganando|juega|juegan|cu[aá]ndo|qu[eé]\s+hora)\b/i
const HISTORICAL = /\b(?:last\s+(?:night|week|season|monday|sunday|thursday)|yesterday|week\s*\d+|\d{4}|ayer|semana\s+pasada)\b/i
const FANTASY_OR_ANALYSIS = /\b(?:fantasy|start\s*(?:or|\/|\s)\s*sit|should\s+i|lineup|waivers?|trade|projections?|touchdowns?|yards|injur\w*|odds|spread|over\s*\/\s*under|predictions?|will\s+win)\b/i
const TONIGHT = /\b(?:today|tonight|hoy|esta\s+noche)\b/i

export async function buildNflPrimetimeAnswer(
  message: string,
  locale: string,
  now = new Date(),
): Promise<string | null> {
  const slot = SLOTS.find((item) => item.pattern.test(message))
  if (!slot || HISTORICAL.test(message) || FANTASY_OR_ANALYSIS.test(message)) return null
  if (!GAME_QUESTION.test(message) && message.replace(slot.pattern, '').replace(/[\s?!.]/g, '')) return null

  const es = locale === 'es'
  const { getLiveScoresForSport, resolveGameState } = await import('@/lib/sports-live-scores-service')
  const scoreboard = await getLiveScoresForSport({ sport: 'NFL', team: null }).catch(() => null)
  const today = formatInTimeZone(now, EASTERN, 'yyyy-MM-dd')
  if (!scoreboard) {
    return es ? `No pude consultar el marcador de ${slot.label} en Marcadores en vivo.`
      : `I couldn't read the ${slot.label} score from Live Scores right now.`
  }

  const candidates = scoreboard.scores.filter((game) => {
    const kickoff = new Date(game.startTime)
    return Number.isFinite(kickoff.getTime())
      && Number(formatInTimeZone(kickoff, EASTERN, 'i')) % 7 === slot.day
      && Number(formatInTimeZone(kickoff, EASTERN, 'H')) >= slot.afterHour
  }).sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime))
  let games = candidates.filter((game) => formatInTimeZone(new Date(game.startTime), EASTERN, 'yyyy-MM-dd') === today)

  if (games.length === 0 && !TONIGHT.test(message)) {
    // A late kickoff can still be live or just final the next Eastern morning.
    games = candidates.filter((game) => {
      const elapsed = now.getTime() - Date.parse(game.startTime)
      const state = resolveGameState(game.status)
      return elapsed >= 0 && elapsed <= 8 * 3_600_000 && (state === 'in_progress' || state === 'final')
    })
    if (games.length === 0) {
      const next = candidates.find((game) => Date.parse(game.startTime) > now.getTime())
      if (next) {
        const nextDay = formatInTimeZone(new Date(next.startTime), EASTERN, 'yyyy-MM-dd')
        games = candidates.filter((game) => formatInTimeZone(new Date(game.startTime), EASTERN, 'yyyy-MM-dd') === nextDay)
      }
    }
  }
  if (games.length === 0) {
    return es ? `Marcadores en vivo no muestra un partido de ${slot.label} para ese horario.`
      : `Live Scores doesn't show a ${slot.label} game for that time.`
  }

  function formatGame(game: LiveScoreRow): string {
    const home = game.homeTeamFull || game.homeTeam
    const away = game.awayTeamFull || game.awayTeam
    const state = resolveGameState(game.status) ?? (game.completed ? 'final' : null)
    if (state === 'scheduled') {
      const time = formatInTimeZone(new Date(game.startTime), EASTERN, 'MMM d, h:mm a')
      return es ? `${away} en ${home} empieza el ${time} ET; todavía no hay marcador.`
        : `${away} at ${home} kicks off ${time} ET. No score yet.`
    }
    if ((state !== 'final' && state !== 'in_progress') || game.homeScore == null || game.awayScore == null) {
      return es ? `${away} en ${home}. Marcadores en vivo todavía no tiene un marcador verificado.`
        : `${away} at ${home}. Live Scores doesn't have a verified score yet.`
    }
    const score = `${away} ${game.awayScore}–${game.homeScore} ${home}`
    if (state === 'final') return `${score} (Final).`
    const updatedAt = scoreboard?.fetchedAt ? new Date(scoreboard.fetchedAt) : null
    const fresh = updatedAt != null && Number.isFinite(updatedAt.getTime())
      && now.getTime() - updatedAt.getTime() <= STALE_AFTER_MS
    if (!fresh) return es ? `${score} (último marcador disponible; el marcador actual no está verificado).`
      : `${score} (last reported score; current score unverified).`
    const leader = game.homeScore > game.awayScore ? home : away
    const tied = game.homeScore === game.awayScore
    const status = es ? (tied ? 'Empatados' : `${leader} va ganando`) : (tied ? 'Tied' : `${leader} lead`)
    const stamp = formatInTimeZone(updatedAt, EASTERN, 'h:mm a')
    return es ? `${score}. ${status}. Actualizado a las ${stamp} ET en Marcadores en vivo.`
      : `${score}. ${status}. Live Scores updated at ${stamp} ET.`
  }

  return games.map(formatGame).join('\n')
}

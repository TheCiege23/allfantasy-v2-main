import { SEVERITY_RANK, type AttentionSignalSeverity, type DecisionOsAttentionSignal } from './attentionSignals'
import { formatTimeLeft, formatTimeLeftEs } from './survivorFinaleSignals'

/**
 * Guilly leagues as Decision OS attention signals (Guilly audit, 2026-12-15: Survivor had ten, Guilly had none).
 *
 * Same contract as `survivorFinaleSignals.ts`: pure, zero I/O, and it only words state the Guilly engine already
 * holds (lib/guillotine/guillotineFormatSignals.ts reads it). League ids only, never names.
 *
 *   guillotine_chop_zone     the manager's own team is at or near the chop line, in THIS week's live scores
 *   guillotine_tiebreak_due  the commissioner has to pick who goes in a tied chop, before the window closes
 *   guillotine_chop_auction  a chopped team's players are up for auction, or about to be
 */
export interface GuillotineSignalInputs {
  leagueId: string
  now: Date
  /** The manager's own team by the live chop line. Null before anyone scores, in a no-chop week, or once out. */
  chopLine: { week: number; tier: 'chop_zone' | 'danger' | 'safe'; pointsFromChopZone: number } | null
  /** Best ball sets its own lineups, so there is nothing to check. */
  bestBall: boolean
  /** Wipeout: the lowest team loses its players and stays in the league. */
  wipeout: boolean
  /** A tied chop waiting for THIS viewer, who is a commissioner. */
  tiebreak: { week: number; deadline: Date } | null
  /** An auction this viewer can bid in: still in the league, and not finished. */
  auction: { week: number; status: 'scheduled' | 'live'; startsAt: string; left: number; total: number } | null
  /** League.language, like the Survivor signals. */
  language?: string | null
}

const HOUR = 3_600_000
/** The commissioner's own last reminder goes out at three hours (lib/guillotine/commissionerTiebreak.ts). */
const TIEBREAK_URGENT_MS = 3 * HOUR

export function deriveGuillotineSignals(input: GuillotineSignalInputs): DecisionOsAttentionSignal[] {
  const { now } = input
  const es = String(input.language ?? '').toLowerCase().startsWith('es')
  const left = (at: Date) => (es ? formatTimeLeftEs : formatTimeLeft)(at.getTime() - now.getTime())
  const out: DecisionOsAttentionSignal[] = []
  const add = (type: DecisionOsAttentionSignal['type'], key: number, severity: AttentionSignalSeverity, title: string, explanation: string, recommendedAction: string | null) =>
    out.push({
      // One per league, kind and chop week, so a consumer can dedupe without wall-clock noise.
      id: `${type}:${input.leagueId}:${key}`,
      leagueId: input.leagueId,
      type,
      severity,
      priorityScore: SEVERITY_RANK[severity],
      title,
      explanation,
      recommendedAction,
      timestamp: now.toISOString(),
      source: 'guillotine',
    })

  const line = input.chopLine
  if (line && line.tier !== 'safe') {
    const week = line.week
    const action = input.bestBall ? null : es ? 'Revisa tu alineación mientras puedas cambiarla.' : 'Check your lineup while you can still change it.'
    if (line.tier === 'danger') {
      const points = Math.abs(line.pointsFromChopZone).toFixed(1)
      add('guillotine_chop_zone', week, 'medium',
        es ? `Estás a ${points} puntos de la línea de corte` : `You're ${points} points from the chop line`,
        es ? `Es tu ventaja en la semana ${week}, con la puntuación en vivo.` : `That is your lead in week ${week}'s live scores.`,
        action)
    } else if (input.wipeout) {
      add('guillotine_chop_zone', week, 'high',
        es ? 'Tus jugadores están en riesgo' : 'Your players are at risk',
        es ? `Si la semana ${week} terminara ahora, tu equipo perdería a todos sus jugadores. Seguiría en la liga.` : `If week ${week} ended now, your team would lose every player. It would stay in the league.`,
        action)
    } else {
      add('guillotine_chop_zone', week, 'high',
        es ? 'Estás en zona de corte' : "You're in the chop zone",
        es ? `Si la semana ${week} terminara ahora, tu equipo quedaría eliminado.` : `If week ${week} ended now, your team would be chopped.`,
        action)
    }
  }

  const tie = input.tiebreak
  if (tie && tie.deadline.getTime() > now.getTime()) {
    add('guillotine_tiebreak_due', tie.week, tie.deadline.getTime() - now.getTime() <= TIEBREAK_URGENT_MS ? 'high' : 'medium',
      es ? `Empate en la eliminación de la semana ${tie.week}: quedan ${left(tie.deadline)}` : `Week ${tie.week}'s chop is tied: ${left(tie.deadline)} to decide`,
      es ? 'Dos o más equipos empataron en la última posición, y en tu liga decide el comisionado.' : 'Two or more teams tied for last, and your league leaves it to the commissioner.',
      es ? 'Elige quién se va, o decidirá la siguiente regla de desempate.' : 'Pick who goes, or the next tiebreak rule decides.')
  }

  const auction = input.auction
  if (auction && auction.left > 0) {
    const explanation = es
      ? 'Los jugadores del equipo eliminado salen de uno en uno y se los lleva la mayor oferta de FAAB.'
      : "The chopped team's players go one at a time to the highest FAAB bid."
    if (auction.status === 'live') {
      add('guillotine_chop_auction', auction.week, 'high',
        es ? `Subasta en vivo: quedan ${auction.left} de ${auction.total} jugadores` : `Chop auction is live: ${auction.left} of ${auction.total} players left`,
        explanation, es ? 'Abre la subasta y haz tu oferta.' : 'Open the auction and bid.')
    } else {
      const startsAt = new Date(auction.startsAt)
      add('guillotine_chop_auction', auction.week, startsAt.getTime() - now.getTime() <= 2 * HOUR ? 'high' : 'medium',
        es ? `La subasta de la eliminación empieza en ${left(startsAt)}` : `Chop auction starts in ${left(startsAt)}`,
        explanation, es ? 'Abre la subasta y mira quién sale.' : 'Open the auction and see who is up.')
    }
  }
  return out
}

import 'server-only'

import { prisma } from '@/lib/prisma'
import { resolveLeagueMembership } from '@/lib/league-access'
import { getWeekBoard } from '@/lib/core-app/weekBoard'
import { leagueWeekFromSettings } from '@/lib/core-app/seasonTimeline'
import { resolveCanonicalWorld } from '@/lib/decision-os/world'
import { activePlayerIds, viewerRosterOf } from '@/lib/chimmy/leagueRosterIndex'
import { resolveNames } from '@/lib/ai-payload/resolveAiTeamContext'
import { enrichLineupAvailability, unavailableForLineup } from '@/lib/chimmy/lineupAvailability'
import { fillLineup, type ImpactPlayer } from '@/lib/decision-os/trade/rosterImpact'
import { isLeagueWeekRefusal, leagueWeekBasis, priceLeagueWeek } from '@/lib/decision-os/trade/leagueWeekPricing'
import { loadNextGameFromSchedule } from '@/lib/chimmy/matchupPreviewGrounding'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { isPirateLeague } from '@/lib/pirate/rules'

type Candidate = ImpactPlayer & { name: string }
export function rankPostWinAdds(own: readonly ImpactPlayer[], candidates: readonly Candidate[], slots: readonly string[]) {
  const base = fillLineup(own, slots)
  if (base.unknownSlots.length || base.assignments.length === 0) return []
  return candidates.flatMap(player => {
    if (player.projectedPoints == null || player.projectedPoints <= 0) return []
    const next = fillLineup([...own, player], slots)
    const filled = next.assignments.find(a => a.playerId === player.playerId)
    if (!filled) return []
    const gain = next.points - base.points
    const slotsFilled = next.assignments.length - base.assignments.length
    if (gain <= 0 && slotsFilled <= 0) return []
    return [{ player, slot: filled.slot, gain, slotsFilled,
      displaced: base.starterIds.find(id => !next.starterIds.includes(id)) ?? null }]
  }).sort((a, b) => b.slotsFilled - a.slotsFilled || b.gain - a.gain || a.player.name.localeCompare(b.player.name))
}

export async function buildPostWinPickupAnswer(leagueId: string, userId: string, locale: string, now = new Date()) {
  const tr = (en: string, es: string) => locale === 'es' ? es : en
  if (!(await resolveLeagueMembership(leagueId, userId)).ok) return null
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: {
    id: true, name: true, season: true, sport: true, settings: true, platform: true,
    platformLeagueId: true, leagueType: true, leagueVariant: true,
  } })
  if (!league) return null
  const name = league.name || 'Your league'
  const native = isNativePlatform(league.platform)
  const pirate = native && isPirateLeague(league)
  const board = (await getWeekBoard(userId, [league], leagueId)).leagueBoard
  if (!board?.yourRosterId || board.season !== league.season) return tr(
    'I could not verify your matchup in ' + name + '. Tell me who you beat and which players you can take.',
    'No pude verificar tu enfrentamiento en ' + name + '. Dime a quién le ganaste y qué jugadores puedes elegir.',
  )
  let week = board.week
  let opponentId = board.yours?.opponent.rosterId ?? null
  let opponent = board.yours?.opponent.name ?? null
  let result = board.yours?.live?.final ? { you: board.yours.live.you, them: board.yours.live.them } : null
  let eligible: Set<string> | null = null
  if (pirate) {
    const { getPirateDashboard } = await import('@/lib/pirate/service')
    const view = await getPirateDashboard(leagueId, userId)
    const claim = view.claims.find(c => c.winnerRosterId === view.myRosterId &&
      c.status === 'awaiting_selection' && !c.scoreCorrectionNeedsReversal &&
      c.selectionDeadlineAt && c.selectionDeadlineAt > now)
    if (!claim) return tr('I found no open player claim for your team in ' + name + '. Check the Pirate tab for the claim result or deadline.',
      'No encontré un reclamo abierto para tu equipo en ' + name + '. Revisa la pestaña Pirate para ver el resultado o la fecha límite.')
    week = claim.week
    if (board.week !== week || opponentId !== claim.loserRosterId) result = null
    opponentId = claim.loserRosterId
    const loser = view.rosters.find(r => r.id === opponentId)
    opponent = loser?.teamName || loser?.ownerName || null
    eligible = new Set(view.claimEligibility[claim.id] ?? [])
  } else if (league.platform === 'sleeper' && league.platformLeagueId) {
    // The matchup board may have advanced after the NFL slate. Use the imported league's own
    // period and a verified two-team pair before looking at the roster on the other side.
    const importedWeek = leagueWeekFromSettings(league.settings)
    if (importedWeek && importedWeek !== board.week) {
      const rows = await prisma.weeklyMatchup.findMany({ where: { leagueId: league.platformLeagueId,
        seasonYear: league.season, week: importedWeek, matchupId: { not: null } },
        select: { rosterId: true, matchupId: true } })
      const mine = rows.filter(row => row.rosterId === board.yourRosterId)
      const rivals = mine.length === 1 ? rows.filter(row => row.matchupId === mine[0]!.matchupId && row.rosterId !== board.yourRosterId) : []
      if (rivals.length === 1) {
        week = importedWeek
        opponentId = rivals[0]!.rosterId
        const team = await prisma.leagueTeam.findUnique({ where: { leagueId_externalId: { leagueId, externalId: opponentId } },
          select: { teamName: true, ownerName: true } })
        opponent = team?.teamName || team?.ownerName || null
        result = null
      }
    }
  }
  if (!opponentId || !opponent) return tr(
    'I can see your team in ' + name + ', but I cannot identify the team you beat. Tell me the opponent or send the eligible players.',
    'Puedo ver tu equipo en ' + name + ', pero no pude identificar a quién le ganaste. Dime el rival o comparte los jugadores elegibles.',
  )
  if (result && result.you <= result.them && !eligible) return tr(
    'The latest completed matchup I can verify in ' + name + ' was Week ' + week + ' against ' + opponent + ' (' + result.you + '–' + result.them + '). Which matchup did you win?',
    'El último enfrentamiento que pude verificar en ' + name + ' fue en la semana ' + week + ' contra ' + opponent + ' (' + result.you + '–' + result.them + '). ¿Cuál ganaste?',
  )
  const targetWeek = week + 1
  const outcome = result
    ? tr('Week ' + week + ' result against ' + opponent + ': ' + result.you + '–' + result.them + '.', 'Resultado de la semana ' + week + ' contra ' + opponent + ': ' + result.you + '–' + result.them + '.')
    : tr('Week ' + week + ' pairs you with ' + opponent + '. The final score is unavailable.', 'En la semana ' + week + ' te enfrentas a ' + opponent + '. El resultado final aún no está disponible.')
  const externalRules = eligible ? '' : tr('Check whether this player is protected before claiming him.', 'Confirma si este jugador está protegido antes de reclamarlo.')
  if (league.sport !== 'NFL') return [outcome, tr('I need league-scored projections for next period to compare the eligible players.', 'Necesito proyecciones con la puntuación de tu liga para comparar a los jugadores elegibles.'), externalRules].filter(Boolean).join('\n\n')
  const world = await resolveCanonicalWorld(leagueId)
  const own = world ? viewerRosterOf(world, userId) : null
  const ownSlots = world?.league.rosterSettings.starterSlots
  const foeTeams = world?.teams.filter(t => t.teamId === opponentId || t.source.sourceTeamId === opponentId) ?? []
  const foeRosters = world?.rosters.filter(r => r.rosterId === opponentId || r.teamId && foeTeams.some(t => t.teamId === r.teamId)) ?? []
  const distinctRosters = new Map(foeRosters.map(r => [JSON.stringify([...r.playerIds].sort()), r]))
  const foe = distinctRosters.size === 1 ? distinctRosters.values().next().value : undefined
  if (!world || !own || !foe || !ownSlots?.length || own.rosterId === foe.rosterId) return [outcome, tr(
    'I could not verify both current rosters and the lineup slots. Sync the league or share the available players and your weakest slot.',
    'No pude verificar ambas plantillas y las posiciones titulares. Sincroniza la liga o comparte los jugadores disponibles y la posición que quieres reforzar.',
  ), externalRules].filter(Boolean).join('\n\n')

  const ownIds = [...new Set(activePlayerIds(own))]
  const owned = new Set(own.playerIds)
  const candidates = [...new Set(activePlayerIds(foe))].filter(id => !owned.has(id) && (!eligible || eligible.has(id)))
  const all = [...ownIds, ...candidates]
  const [rawNames, basis, schedule] = await Promise.all([
    resolveNames('NFL', all, 150),
    leagueWeekBasis(world.league, { latestWeek: async () => ({ season: String(league.season), week: targetWeek }) }),
    loadNextGameFromSchedule({ league, season: league.season, week, yourRosterId: board.yourRosterId }).catch(() => null),
  ])
  const names = await enrichLineupAvailability('NFL', rawNames)
  const positions = new Map(all.map(id => [id, names.get(id)?.position ?? null]))
  let prices = isLeagueWeekRefusal(basis) ? new Map<string, ImpactPlayer>() : await priceLeagueWeek(basis, all, positions)
  const projected = ownIds.some(id => prices.get(id)?.projectedPoints != null) && candidates.some(id => prices.get(id)?.projectedPoints != null)
  let weeks: number[] = []
  if (!projected && league.platform === 'sleeper' && league.platformLeagueId && all.length > 0) {
    const scores = await prisma.leaguePlayerWeeklyScore.findMany({ where: { leagueId: league.platformLeagueId,
      seasonYear: league.season, week: { gte: Math.max(1, week - 3), lt: week },
      source: 'sleeper', playerId: { in: all } }, select: { playerId: true, week: true, points: true } })
    weeks = [...new Set(scores.map(s => s.week))].sort((a, b) => a - b)
    prices = new Map(all.flatMap(id => {
      const rows = scores.filter(s => s.playerId === id && Number.isFinite(s.points))
      const position = positions.get(id)
      return rows.length >= 2 && position ? [[id, { playerId: id, position,
        projectedPoints: rows.reduce((sum, row) => sum + row.points, 0) / rows.length }] as const] : []
    }))
  }
  const playable = (id: string) => {
    const row = prices.get(id)
    return row?.position && row.projectedPoints != null && !unavailableForLineup(names.get(id)?.injury) ? row : null
  }
  const ownPlayers = ownIds.flatMap(id => playable(id) ?? [])
  const options = candidates.flatMap(id => {
    const name = names.get(id)?.name
    const row = playable(id)
    return row && name ? [{ ...row, name }] : []
  })
  const ranked = rankPostWinAdds(ownPlayers, options, ownSlots)
  const lead = ranked[0]
  const nextOpponent = schedule ? tr('Next opponent on the stored schedule: ' + schedule.opponentName + '.', 'Próximo rival según el calendario: ' + schedule.opponentName + '.') : ''
  if (!lead) return [outcome, nextOpponent, tr(
    'I could not verify a lineup upgrade for Week ' + targetWeek + '. Share the eligible player list and I can compare the options once projections are available.',
    'No pude verificar una mejora para la semana ' + targetWeek + '. Comparte la lista de jugadores elegibles y podré compararlos cuando haya proyecciones.',
  ), externalRules].filter(Boolean).join('\n\n')
  const first = eligible
    ? tr('Take ' + lead.player.name + ' (' + lead.slot + ').', 'Elige a ' + lead.player.name + ' (' + lead.slot + ').')
    : tr('If ' + lead.player.name + ' is eligible and ' + opponent + ' is the team you beat, take ' + lead.player.name + ' for your ' + lead.slot + ' spot.', 'Si ' + lead.player.name + ' es elegible y ' + opponent + ' fue el equipo al que ganaste, elige a ' + lead.player.name + ' para tu posición ' + lead.slot + '.')
  const reason = projected ? tr(
    'Among the players I could price, that adds ' + lead.gain.toFixed(1) + ' projected points to your best Week ' + targetWeek + ' lineup from known projections.',
    'Entre los jugadores con proyección, suma ' + lead.gain.toFixed(1) + ' puntos proyectados a tu mejor alineación de la semana ' + targetWeek + '.',
  ) : tr(
    'Week ' + targetWeek + ' projections are unavailable. Using recorded league scoring from weeks ' + weeks.join(', ') + ', that improves the best lineup I could compare by ' + lead.gain.toFixed(1) + ' points on a recent-form basis.',
    'No hay proyecciones para la semana ' + targetWeek + '. Con la puntuación registrada en las semanas ' + weeks.join(', ') + ', la mejor alineación comparable mejora ' + lead.gain.toFixed(1) + ' puntos según el rendimiento reciente.',
  )
  const displaced = lead.displaced ? names.get(lead.displaced)?.name : null
  const lineupEffect = lead.slotsFilled
    ? tr('He fills one starting slot that the priced roster leaves open.', 'Cubre una posición titular que quedaba vacante entre los jugadores comparables.')
    : displaced ? tr('He moves ahead of ' + displaced + ' in that lineup.', 'En esa alineación, queda por delante de ' + displaced + '.') : ''
  const backup = ranked[1]?.player.name
  return [first, [reason, lineupEffect].filter(Boolean).join(' '), outcome, nextOpponent, backup && tr('Backup option: ' + backup + '.', 'Alternativa: ' + backup + '.'), externalRules].filter(Boolean).join('\n\n')
}

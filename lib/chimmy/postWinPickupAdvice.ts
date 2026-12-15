import 'server-only'

import { readSavedRosterLayout } from '@/lib/redraft-core-contract/savedRosterLayout'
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
import { liveLeagueMatchups } from '@/lib/sleeper/liveLeagueFeed'

type Candidate = ImpactPlayer & { name: string }
// Hosted Pirate leagues can keep the lineup in the saved redraft layout only.
// Keep an unknown layout unknown so advice never assumes default starter slots.
export function pirateAdviceSlots(slots: string[] | null | undefined, settings: unknown) {
  if (slots?.length) return slots
  return readSavedRosterLayout('NFL', settings)?.starterOrder.map(slot =>
    slot === 'FLX' ? 'FLEX' : slot === 'SF' ? 'SUPERFLEX' : slot,
  )
}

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


type ImportedWeekRow = { rosterId: string; matchupId: number | null; pointsFor: number }
type StoredResult = { you: number; them: number }

/** Use the week the user won in. An unsettled board is the week they are preparing for. */
export function importedPostWinSourceWeek(activeWeek: number, board: { week: number; finalized: boolean }, requested: number | null) {
  return requested ?? (activeWeek === board.week && board.finalized ? activeWeek : activeWeek - 1)
}

export function importedPostWinPair(rows: readonly ImportedWeekRow[], ownRosterId: string) {
  const mine = rows.filter(row => row.rosterId === ownRosterId && row.matchupId != null)
  if (mine.length !== 1) return null
  const other = rows.filter(row => row.matchupId === mine[0]!.matchupId && row.rosterId !== ownRosterId)
  if (other.length !== 1) return null
  const you = mine[0]!.pointsFor
  const them = other[0]!.pointsFor
  // Imported schedules contain a 0–0 for upcoming games. A real result includes at least one score.
  if (!Number.isFinite(you) || !Number.isFinite(them) || (you === 0 && them === 0)) return null
  return { opponentRosterId: other[0]!.rosterId, result: { you, them } }
}

export async function buildPostWinPickupAnswer(leagueId: string, userId: string, locale: string, now = new Date(), requestedSourceWeek: number | null = null) {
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
  let result: StoredResult | null = board.yours?.live?.final ? { you: board.yours.live.you, them: board.yours.live.them } : null
  let eligible: Set<string> | null = null
  let archivedOpponentPlayers: Set<string> | null = null
  if (pirate) {
    const { getPirateDashboard } = await import('@/lib/pirate/service')
    const view = await getPirateDashboard(leagueId, userId)
    const claim = view.claims.find(c => c.winnerRosterId === view.myRosterId &&
      (requestedSourceWeek == null || c.week === requestedSourceWeek) &&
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
    const activeWeek = Math.max(leagueWeekFromSettings(league.settings) ?? 0, board.week)
    week = importedPostWinSourceWeek(activeWeek, { week: board.week, finalized: board.yours?.live?.final === true }, requestedSourceWeek)
    if (week < 1) return tr('I couldn’t verify a completed matchup before Week 1.', 'No pude verificar un enfrentamiento terminado antes de la semana 1.')
    const pairingIsSettled = week < activeWeek || (week === board.week && board.yours?.live?.final === true)
    const rows = pairingIsSettled ? await prisma.weeklyMatchup.findMany({
      where: { leagueId: league.platformLeagueId, seasonYear: league.season, week, matchupId: { not: null } },
      select: { rosterId: true, matchupId: true, pointsFor: true },
    }) : []
    const pair = importedPostWinPair(rows, board.yourRosterId)
    if (!pair) return tr(
      'I couldn’t verify a played Week ' + week + ' matchup in ' + name + '. Tell me who you beat and which players you can take.',
      'No pude verificar un enfrentamiento jugado en la semana ' + week + ' en ' + name + '. Dime a quién le ganaste y qué jugadores puedes elegir.',
    )
    opponentId = pair.opponentRosterId
    result = pair.result
    const [team, archive, source] = await Promise.all([
      prisma.leagueTeam.findUnique({ where: { leagueId_externalId: { leagueId, externalId: opponentId } },
        select: { teamName: true, ownerName: true } }),
      prisma.leaguePlayerWeeklyScore.findMany({ where: { leagueId: league.platformLeagueId, seasonYear: league.season,
        week, rosterId: Number(opponentId), source: 'sleeper' }, select: { playerId: true } }),
      liveLeagueMatchups(league.platformLeagueId, week).catch(() => null),
    ])
    opponent = team?.teamName || team?.ownerName || null
    const sourceMatchupId = source?.find(team => String(team.roster_id) === board.yourRosterId)?.matchup_id
    const sourcePair = sourceMatchupId == null ? [] : source?.filter(row => row.matchup_id === sourceMatchupId) ?? []
    const sourceOpponent = sourcePair.length === 2 ? sourcePair.find(row => String(row.roster_id) === opponentId) : undefined
    const players = sourceOpponent?.players?.filter(id => typeof id === 'string' && id !== '0')
    archivedOpponentPlayers = new Set(players?.length ? players : archive.map(row => row.playerId))
  } else if (!result || (requestedSourceWeek != null && requestedSourceWeek !== week)) {
    return tr(
      'I couldn’t verify the completed matchup in ' + name + '. Tell me who you beat and which players you can take.',
      'No pude verificar el enfrentamiento terminado en ' + name + '. Dime a quién le ganaste y qué jugadores puedes elegir.',
    )
  }
  if (!opponentId || !opponent) return tr(
    'I can see your team in ' + name + ', but I cannot identify the team you beat. Tell me the opponent or send the eligible players.',
    'Puedo ver tu equipo en ' + name + ', pero no pude identificar a quién le ganaste. Dime el rival o comparte los jugadores elegibles.',
  )
  const scoreDisagrees = !eligible && result != null && result.you <= result.them
  const targetWeek = week + 1
  const outcome = result
    ? tr('The stored Week ' + week + ' head-to-head score against ' + opponent + ' is ' + result.you.toFixed(2) + '–' + result.them.toFixed(2) + '.', 'El marcador registrado de la semana ' + week + ' contra ' + opponent + ' es ' + result.you.toFixed(2) + '–' + result.them.toFixed(2) + '.')
    : tr('Week ' + week + ' pairs you with ' + opponent + '. The final score is unavailable.', 'En la semana ' + week + ' te enfrentas a ' + opponent + '. El resultado final aún no está disponible.')
  const externalRules = eligible ? '' : tr('Check whether this player is protected before claiming him.', 'Confirma si este jugador está protegido antes de reclamarlo.')
  if (archivedOpponentPlayers?.size === 0) return [outcome, tr(
    'I couldn’t verify the players on ' + opponent + '’s Week ' + week + ' roster. Share the eligible list and I can compare them for Week ' + targetWeek + '.',
    'No pude verificar los jugadores de ' + opponent + ' en la semana ' + week + '. Comparte la lista elegible y podré compararlos para la semana ' + targetWeek + '.',
  )].join('\n\n')
  if (league.sport !== 'NFL') return [outcome, tr('I need league-scored projections for next period to compare the eligible players.', 'Necesito proyecciones con la puntuación de tu liga para comparar a los jugadores elegibles.'), externalRules].filter(Boolean).join('\n\n')
  const world = await resolveCanonicalWorld(leagueId)
  const own = world ? viewerRosterOf(world, userId) : null
  const storedSlots = world?.league.rosterSettings.starterSlots
  const ownSlots = pirate ? pirateAdviceSlots(storedSlots, league.settings) : storedSlots
  // The Pirate matchup points at RedraftRoster. The decision engine indexes Roster.
  const linkedRoster = pirate
    ? await prisma.roster.findFirst({ where: { leagueId, redraftRosterId: opponentId }, select: { id: true } })
    : null
  const foeTeams = world?.teams.filter(t => t.teamId === opponentId || t.source.sourceTeamId === opponentId) ?? []
  const foeRosters = world?.rosters.filter(r => linkedRoster
    ? r.rosterId === linkedRoster.id
    : r.rosterId === opponentId || r.teamId && foeTeams.some(t => t.teamId === r.teamId)) ?? []
  const distinctRosters = new Map(foeRosters.map(r => [JSON.stringify([...r.playerIds].sort()), r]))
  const foe = distinctRosters.size === 1 ? distinctRosters.values().next().value : undefined
  if (!world || !own || !foe || !ownSlots?.length || own.rosterId === foe.rosterId) return [outcome, tr(
    'I could not verify both current rosters and the lineup slots. Sync the league or share the available players and your weakest slot.',
    'No pude verificar ambas plantillas y las posiciones titulares. Sincroniza la liga o comparte los jugadores disponibles y la posición que quieres reforzar.',
  ), externalRules].filter(Boolean).join('\n\n')

  const ownIds = [...new Set(activePlayerIds(own))]
  const owned = new Set(own.playerIds)
  const candidates = [...new Set(activePlayerIds(foe))].filter(id =>
    !owned.has(id) && (!eligible || eligible.has(id)) && (!archivedOpponentPlayers || archivedOpponentPlayers.has(id)))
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
      seasonYear: league.season, week: { gte: Math.max(1, week - 2), lte: week },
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
  const nextOpponent = schedule ? tr('Your Week ' + targetWeek + ' opponent is ' + schedule.opponentName + '.', 'Tu rival de la semana ' + targetWeek + ' es ' + schedule.opponentName + '.') : ''
  if (!lead) return [outcome, nextOpponent, tr(
    'I could not verify a lineup upgrade for Week ' + targetWeek + '. Share the eligible player list and I can compare the options once projections are available.',
    'No pude verificar una mejora para la semana ' + targetWeek + '. Comparte la lista de jugadores elegibles y podré compararlos cuando haya proyecciones.',
  ), externalRules].filter(Boolean).join('\n\n')
  const first = eligible
    ? tr('Take ' + lead.player.name + ' (' + lead.slot + ').', 'Elige a ' + lead.player.name + ' (' + lead.slot + ').')
    : scoreDisagrees ? tr(
      'If your Week ' + week + ' Pirate result gives you a claim from ' + opponent + ', take ' + lead.player.name + ' for Week ' + targetWeek + ' if eligible.',
      'Si tu resultado de Pirate en la semana ' + week + ' te permite reclamar de ' + opponent + ', elige a ' + lead.player.name + ' para la semana ' + targetWeek + ' si es elegible.',
    ) : tr(
      'Take ' + lead.player.name + ' from ' + opponent + ' for Week ' + targetWeek + ' if eligible.',
      'Elige a ' + lead.player.name + ' de ' + opponent + ' para la semana ' + targetWeek + ' si es elegible.',
    )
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
  return [scoreDisagrees && outcome, first, [reason, lineupEffect].filter(Boolean).join(' '), !scoreDisagrees && outcome, nextOpponent, backup && tr('Backup option: ' + backup + '.', 'Alternativa: ' + backup + '.'), externalRules].filter(Boolean).join('\n\n')
}

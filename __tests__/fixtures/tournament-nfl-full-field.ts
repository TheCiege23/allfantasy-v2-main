import { expect } from 'vitest'
import { prisma } from '@/lib/prisma'
import { loadSeasonRoomOperations } from '@/lib/tournament/seasonRoomOperations'
import { runSeasonTournament } from '@/lib/tournament/seasonTournamentAutomation'

type Room = { leagueId: string | null; draftSessionId: string | null }
const fixtureRefresh = async () => ({ ready: true, refreshed: false, players: 180, blockers: [] })

export async function startScheduledFixtureDrafts(tournamentId: string, owner: string, rooms: Room[], at: Date, delayedLeagueId?: string) {
  const ids = rooms.map(room => room.draftSessionId!)
  const timer = performance.now()
  const check = () => runSeasonTournament(tournamentId, at, {
    refreshDraft: async leagueId => ({ ...await fixtureRefresh(), ready: leagueId !== delayedLeagueId }),
  })
  const runs = await Promise.all([check(), check()])
  expect(runs.flatMap(result => result.errors)).toEqual([])
  expect(runs.map(result => result.processed).sort((a, b) => a - b)).toEqual([0, rooms.length])
  const delayedUntil = new Date(at.getTime() + 1000)
  if (delayedLeagueId) {
    const where = { leagueId: delayedLeagueId, id: { in: ids } }
    expect(await prisma.draftSession.findFirstOrThrow({ where })).toMatchObject({ startedAt: null })
    expect((await check()).errors).toEqual([])
    expect((await runSeasonTournament(tournamentId, delayedUntil, { refreshDraft: fixtureRefresh })).errors).toEqual([])
  }
  const sessions = await prisma.draftSession.findMany({ where: { id: { in: ids } } })
  expect(sessions).toHaveLength(rooms.length)
  for (const session of sessions) {
    expect(session).toMatchObject({ status: 'in_progress', startedAt: session.leagueId === delayedLeagueId ? delayedUntil : at })
  }
  const starts = await prisma.tournamentAuditLog.count({ where: { tournamentId, action: 'season_draft_started',
    targetId: { in: rooms.map(room => room.leagueId!) } } })
  expect(starts).toBe(rooms.length)
  const view = (await loadSeasonRoomOperations(tournamentId, owner, at))!
  const liveRooms = view.rooms.filter(room => rooms.some(binding => binding.leagueId === room.leagueId))
  expect(liveRooms).toHaveLength(rooms.length)
  expect(liveRooms.every(room => room.status === 'in_progress' && room.health === 'Draft in progress' && room.open === 0)).toBe(true)
  console.log(JSON.stringify({ scenario: 'scheduled starts', rooms: rooms.length, ownerTableRows: view.rooms.length,
    healthLabels: [...new Set(liveRooms.map(room => room.health))], elapsedMs: Math.round(performance.now() - timer) }))
}

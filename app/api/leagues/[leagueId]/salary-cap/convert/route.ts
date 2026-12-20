import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { nativeFormatPatch } from '@/lib/league/nativeFormatPatch'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { upsertSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { refreshContractLedgers } from '@/lib/salary-cap/CapCalculationService'
import { checkReservedRoom } from '@/lib/salary-cap/pickReserves'

class Refused extends Error {}

export async function POST(req: Request, ctx: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await ctx.params
  const session = await getServerSession(authOptions as never) as {user?: {id?: string}} | null
  const actor = session?.user?.id
  if (!actor || !await canCommissionerAct(leagueId, actor, 'league')) return NextResponse.json({ error: 'Commissioner access required.' }, { status: 403 })
  const input = await req.json().catch(() => null)
  if (!input || !Number.isSafeInteger(input.cap) || input.cap < 10 || input.cap > 100000) return NextResponse.json({ error: 'Enter a valid whole dollar cap.' }, { status: 400 })
  try {
    const result = await prisma.$transaction(async tx => {
      const league = await tx.league.findUniqueOrThrow({ where: { id: leagueId }, select: {
        settings: true, season: true, platform: true, leagueType: true, leagueVariant: true, isDynasty: true,
        lifecycleState: true, salaryCapConfig: { select: { id: true } }, dynastyConfig: true, sport: true,
      } })
      if (!isNativePlatform(league.platform) || !league.isDynasty || league.leagueType !== 'dynasty' ||
          league.salaryCapConfig || !['setup','offseason','completed'].includes(String(league.lifecycleState)) ||
          !league.season || await tx.draftSession.count({ where: { leagueId, status: { in: ['pre_draft','in_progress','paused'] } } }))
        throw new Refused('Convert a standard dynasty during setup or offseason with no open draft.')
      const rosters = await tx.roster.findMany({ where: { leagueId }, orderBy: { id: 'asc' }, select: { id: true, playerData: true, redraftRoster: { select: { teamName: true, players: { where: { droppedAt: null }, select: { playerId: true, playerName: true } } } } } })
      const players = rosters.flatMap(r => {
        const live = new Map(r.redraftRoster?.players.map(p => [p.playerId,p.playerName]) ?? [])
        const ids = new Set([...getRosterPlayerIds(r.playerData), ...live.keys()])
        if (ids.has('[object Object]') || ids.has('')) throw new Refused('Repair missing player identifiers before converting.')
        return [...ids].sort().map(playerId => ({ rosterId: r.id, playerId, playerName: live.get(playerId) ?? null }))
      })
      if (new Set(players.map(p => p.playerId)).size !== players.length) throw new Refused('Resolve duplicate player ownership first.')
      const picks = await tx.futureDraftPick.findMany({ where: { leagueId, status: 'active' }, orderBy: { id: 'asc' },
        select: { id: true, currentOwnerId: true, pickSeason: true, round: true } })
      const version = JSON.stringify([league.season, league.lifecycleState, players, picks])
      const maxYears = ['NCAAB','NCAAF'].includes(String(league.sport)) ? 3 : 4
      if (input.confirm !== true) return { version, picks, maxYears, rows: players.map(p => ({ ...p, teamName: rosters.find(r=>r.id === p.rosterId)?.redraftRoster?.teamName, salary: 1, years: 1 })) }
      if (input.version !== version || !Array.isArray(input.rows) || input.rows.length !== players.length)
        throw new Refused('The roster or picks changed. Preview again.')
      const contracts = players.map((player,i) => {
        const row = input.rows[i]
        if (!row || row.playerId !== player.playerId || row.rosterId !== player.rosterId ||
          !Number.isSafeInteger(row.salary) || row.salary < 1 || row.salary > input.cap ||
          !Number.isSafeInteger(row.years) || row.years < 1 || row.years > maxYears)
          throw new Refused('Every player needs a valid salary and term.')
        return { ...player, salary: Number(row.salary), yearsTotal: Number(row.years) }
      })
      const patch = nativeFormatPatch('salary_cap', league.settings)
      await tx.league.update({ where: { id: leagueId }, data: { ...patch, leagueType: 'salary_cap',
        settings: { ...patch.settings, capStartYear: league.season, dynasty_rookie_draft_calendar: { autoOpen: true, autoStartDays: 7, ...((patch.settings as Record<string,unknown>).dynasty_rookie_draft_calendar as object ?? {}) } }, draftPickTrading: true } })
      const config = await upsertSalaryCapConfig(leagueId, { startupCap: input.cap, auctionHoldback: 0, startupDraftType: 'auction',
        futureDraftType: league.dynastyConfig?.rookieDraftType ?? 'snake', weightedLotteryEnabled: league.dynastyConfig?.rookiePickOrderMethod === 'weighted_lottery',
        rolloverMax: Math.min(input.cap,25) }, tx)
      if (!config?.configId) throw new Refused('Could not establish cap rules.')
      await tx.playerContract.createMany({ data: contracts.map(c => ({ ...c, leagueId, configId: config.configId,
        yearSigned: league.season!, contractYear: 1, status: 'active', source: 'dynasty_conversion' })) })
      for (const r of rosters) await refreshContractLedgers(tx, config, r.id, league.season, maxYears, true)
      await checkReservedRoom(tx, config, rosters.map(r => r.id))
      await tx.salaryCapEventLog.create({ data: { leagueId, configId: config.configId, eventType: 'dynasty_conversion',
        metadata: JSON.parse(JSON.stringify({ actor, prior: league, players, picks, contracts })) } })
      return { saved: true }
    }, { isolationLevel: 'Serializable', timeout: 60000 })
    return NextResponse.json(result)
  } catch (error) {
    return NextResponse.json({ error: error instanceof Refused ? error.message : 'Conversion rolled back. Check team totals and future pick costs, then preview again.' }, { status: 409 })
  }
}

import { randomUUID } from 'node:crypto'
import { getServerSession } from 'next-auth'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { competitionStatus, competitionStatusSelect, settingsObject } from '@/lib/league/competitionStatus'
import { NativeConversionRefusal } from '@/lib/league/convertImportedLeagueInPlace'
import { nativeSwitchRefusal, readNativeSwitchAccess, recordConfirmedCommissioner } from '@/lib/league/nativeSwitchAccess'
import { takeOverImportedZombieLeague } from '@/lib/zombie/importedTakeover'
import { takeoverInput } from '@/lib/zombie/importedTakeoverInput'
import { readCompetitionTracker } from '@/lib/league/competitionTracker'

export const dynamic = 'force-dynamic'
type Context = { params: Promise<{ leagueId: string }> }
const message = (error: string, status: number) => NextResponse.json({ error }, { status })
const input = z.discriminatedUnion('action', [
  takeoverInput,
  z.object({ action: z.literal('close'), season: z.number().int(), reason: z.string().trim().min(8).max(500), confirmed: z.literal(true) }),
  z.object({ action: z.literal('reopen'), season: z.number().int(), reason: z.string().trim().min(8).max(500) }),
  z.object({ action: z.literal('linkZombie'), season: z.number().int(), universeId: z.string().max(64).optional().nullable(), universeName: z.string().trim().max(100).optional(), leagueIds: z.array(z.string().min(1).max(64)).min(1).max(50) }),
  z.object({ action: z.literal('snapshot'), season: z.number().int(), week: z.number().int().min(1).max(52),
    survivors: z.number().int().min(0), zombies: z.number().int().min(0), hordeConfirmed: z.boolean().default(false), reason: z.string().trim().min(8).max(500) }),
])

export async function GET(_req: Request, context: Context) {
  const { leagueId } = await context.params
  const viewer = (await getServerSession(authOptions))?.user?.id
  if (!viewer) return message('Sign in to see this tracker.', 401)
  if (!await canAccessLeagueDraft(leagueId, viewer)) return message('Tracker not found.', 404)
  const canManage = await canCommissionerAct(leagueId, viewer, 'head')
  const tracker = await readCompetitionTracker(leagueId, viewer, canManage)
  return tracker ? NextResponse.json(tracker) : message('Tracker not found.', 404)
}

export async function POST(req: Request, context: Context) {
  const { leagueId } = await context.params
  const viewer = (await getServerSession(authOptions))?.user?.id
  if (!viewer) return message('Sign in to make changes.', 401)
  if (!await canCommissionerAct(leagueId, viewer, 'head')) return message('Only the head commissioner can make this change.', 403)
  const body = input.safeParse(await req.json().catch(() => null))
  if (!body.success) return message('Check the details and try again.', 400)
  const change = body.data

  try {
    if (change.action === 'takeover') {
      // The takeover switches the league onto AllFantasy, so it asks what the switch asks. Every other action here only
      // tracks the league, and stays open to whoever imported it.
      const access = await readNativeSwitchAccess(leagueId, viewer, 'switch')
      const notHost = nativeSwitchRefusal(access, { confirmed: change.confirmCommissioner === true })
      if (notHost) return notHost
      const result = await takeOverImportedZombieLeague(leagueId, viewer, change)
      await recordConfirmedCommissioner(leagueId, viewer, access)
      return NextResponse.json({ ok: true, ...result })
    }
    return await prisma.$transaction(async tx => {
      const league = await tx.league.findUnique({ where: { id: leagueId }, select: {
        ...competitionStatusSelect, id: true, userId: true, sport: true, leagueSize: true, platform: true, lockAllMoves: true,
      } })
      if (!league || league.userId !== viewer) return message('Only the league owner can make this change.', 403)
      if (change.season !== league.season) return message('The league season changed. Refresh and try again.', 409)
      const settings = settingsObject(league.settings)
      const now = new Date()

      async function audit(id: string, type: string, summary: string) {
        await tx.auditFeedEntry.create({ data: { eventId: randomUUID(), leagueId: id, type, summary,
          sport: league!.sport, actorType: 'user', actorId: viewer, occurredAt: now } })
      }

      if (change.action === 'linkZombie') {
        const existingUniverse = change.universeId ? await tx.zombieUniverse.findFirst({ where: {
          id: change.universeId, sport: league.sport,
          OR: [{ commissionedByUserId: viewer }, { commissionedByUserId: null, createdByUserId: viewer }],
        }, select: { id: true } }) : null
        if (change.universeId && !existingUniverse) return message('Choose a Zombie Universe you commission for this sport.', 404)
        if (!existingUniverse && !change.universeName) return message('Enter the new Universe name.', 400)
        const ids = [...new Set([leagueId, ...change.leagueIds])]
        const imports = await tx.league.findMany({ where: { id: { in: ids }, userId: viewer, sport: league.sport, season: league.season }, select: {
          id: true, name: true, platform: true, leagueSize: true,
          tournamentShellLeague: { select: { id: true } }, legacyTournamentLeague: { select: { id: true } },
          zombieLeague: { select: { universeId: true, status: true } },
        } })
        if (imports.length !== ids.length || imports.some(row => isNativePlatform(row.platform) || row.tournamentShellLeague || row.legacyTournamentLeague ||
          (row.zombieLeague != null && (row.zombieLeague.universeId !== existingUniverse?.id || row.zombieLeague.status !== 'external')))) {
          return message('Each league must be an eligible import you own in this sport and season.', 409)
        }
        const universe = existingUniverse ?? await tx.zombieUniverse.create({
          data: { name: change.universeName!, sport: league.sport, createdByUserId: viewer, commissionedByUserId: viewer, tiersEnabled: false },
          select: { id: true },
        })
        for (const row of imports) {
          if (row.zombieLeague) continue
          await tx.zombieLeague.create({ data: { leagueId: row.id, universeId: universe.id, name: row.name?.slice(0,128),
            season: league.season, sport: league.sport, teamCount: row.leagueSize ?? 12, status: 'external', weeklyUpdateAutoPost: false, commissionerId: viewer } })
          await audit(row.id, 'competition.external_zombie_linked', 'Imported league linked to the Zombie Universe.')
        }
        return NextResponse.json({ ok: true })
      }

      if (change.action === 'snapshot') {
        const linked = await tx.zombieLeague.findUnique({ where: { leagueId }, select: { status: true, universeId: true, hordeTakeoverWeek: true } })
        if (!linked?.universeId || linked.status !== 'external') return message('This league does not use external outbreak records.', 409)
        if (change.survivors + change.zombies > (league.leagueSize ?? 200)) return message('The totals exceed the league size.', 400)
        if (change.hordeConfirmed && (change.survivors !== 0 || change.zombies === 0)) return message('Confirm takeover only when no survivors remain and zombies are recorded.', 400)
        if (linked.hordeTakeoverWeek != null && change.survivors === 0 && !change.hordeConfirmed) return message('Confirm the takeover when publishing another zero-survivor snapshot.', 400)
        const old = settingsObject(settings.externalOutbreakSnapshot)
        if (old.season === league.season && typeof old.week === 'number' && old.week > change.week) return message('Use the latest published week.', 409)
        await tx.league.update({ where: { id: leagueId }, data: { settings: toPrismaJsonInput({ ...settings,
          externalOutbreakSnapshot: { season: league.season, week: change.week, survivors: change.survivors, zombies: change.zombies, recordedAt: now.toISOString() },
        }) } })
        if (change.hordeConfirmed || linked.hordeTakeoverWeek != null) {
          await tx.zombieLeague.update({ where: { leagueId }, data: {
            hordeTakeoverWeek: change.hordeConfirmed ? (linked.hordeTakeoverWeek ?? change.week) : null,
          } })
        }
        await audit(leagueId, 'competition.external_outbreak_published',
          'Week ' + change.week + ' snapshot · ' + change.survivors + ' survivors · ' + change.zombies + ' zombies. ' + change.reason)
        return NextResponse.json({ ok: true })
      }

      const status = competitionStatus(league)
      if (change.action === 'close' && !status.canClose) return message('This competition is already closed or needs review before it can close.', 409)
      if (change.action === 'reopen' && (status.cause !== 'commissioner' || status.correctionHeld)) return message('Only a manually closed competition can reopen here.', 409)
      const next = { ...settings }
      delete next.competitionClosure
      const isNative = isNativePlatform(league.platform)
      const previousLock = settingsObject(settings.competitionClosure).previousLockAllMoves
      if (change.action === 'close') next.competitionClosure = {
        season: league.season, closedAt: now.toISOString(), closedBy: viewer,
        ...(isNative ? { previousLockAllMoves: league.lockAllMoves === true } : {}),
      }
      await tx.league.update({ where: { id: leagueId }, data: {
        settings: toPrismaJsonInput(next),
        ...(isNative && change.action === 'close' ? { lockAllMoves: true } : {}),
        ...(isNative && change.action === 'reopen' && typeof previousLock === 'boolean' ? { lockAllMoves: previousLock } : {}),
      } })
      await audit(leagueId, 'competition.' + change.action, (change.action === 'close' ? 'Competition closed. ' : 'Competition reopened. ') + change.reason)
      return NextResponse.json({ ok: true })
    }, { isolationLevel: 'Serializable', timeout: 20_000 })
  } catch (error) {
    if (error instanceof NativeConversionRefusal) return message(error.blockers[0]?.title ?? error.message, 409)
    if (error && typeof error === 'object' && 'code' in error && ['P2002', 'P2034'].includes(String(error.code))) {
      return message('Another update was saved first. Refresh and try again.', 409)
    }
    throw error
  }
}

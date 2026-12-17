/**
 * This week for one manager, in facts Chimmy can quote: who they play and in what role, what a loss or win
 * does, which items they hold and what each one is worth, and when each choice locks.
 *
 * Without it "should I use my serums now or wait?" was answered from two counts and a config line. Nothing
 * here decides anything: the same engine rules are read and described, and a fact that cannot be read is
 * stated as unknown instead of guessed.
 *
 * SECRECY. Every role comes from `resolveWhispererViewer` + the shared redaction, so a hidden Whisperer
 * reads as a Survivor here as on every other screen. The caution that a Survivor may be the Whisperer is
 * added for EVERY Survivor opponent in a secret league; adding it only when true would be the leak.
 */
import { prisma } from '@/lib/prisma'
import { loadNativeWeekResults } from '@/lib/zombie/ZombieInfectionEngine'
import { pickMyMatchup, zombieRosterDisplayNames, type ZombieMyMatchup } from '@/lib/zombie/zombieHomeSummary'
import { resolveWhispererViewer } from '@/lib/zombie/whispererViewer'
import { redactStatusEntries } from '@/lib/zombie/whispererRedaction'
import { getZombieRulesForSport } from '@/lib/zombie/zombieRules'
import { WEAPON_LABELS, WEAPON_POINTS, readyItem, type BetaItem } from '@/lib/zombie/beta2025Items'
import { lastStarterDeadline } from '@/lib/zombie/beta2025ItemService'
import { trustedZombieWeekStart } from '@/lib/zombie/zombieWeekGameStart'

/** A lock time: known, or unknown because a schedule or lineup could not be read. */
export type ZombieLock = Date | null

export type ZombieWeekFactsInput = {
  week: number
  now: Date
  myStatus: string | null
  matchup: ZombieMyMatchup | null
  opponentName: string | null
  /** As this viewer may see it. */
  opponentStatus: string | null
  /** The viewer may not know who the Whisperer is. */
  whispererHidden: boolean
  lossToZombieInfects: boolean
  lossToWhispererInfects: boolean
  /** Simple Zombie has no weapons or ambushes. */
  enhanced: boolean
  readyItems: readonly BetaItem[]
  reviveSerums: number
  ambushesLeft: number
  /** When this manager's last starter begins: items lock then. */
  itemLock: ZombieLock
  /** When the scoring period's first game begins: ambushes lock then. */
  firstGame: ZombieLock
}

const role = (status: string | null): 'survivor' | 'zombie' | 'whisperer' | null => {
  const s = (status ?? '').toLowerCase()
  if (s.includes('whisperer')) return 'whisperer'
  if (s.includes('zombie')) return 'zombie'
  return s ? 'survivor' : null
}

const when = (at: ZombieLock, now: Date, label: string): string =>
  at == null
    ? `${label}: unknown right now. Say so and point to the app; do not estimate it.`
    : at.getTime() <= now.getTime()
      ? `${label}: already passed (${at.toISOString()}).`
      : `${label}: ${at.toISOString()} (UTC).`

/** Pure: the sentences, in order. */
export function describeZombieWeek(f: ZombieWeekFactsInput): string[] {
  const out: string[] = []
  const me = role(f.myStatus)
  const them = role(f.opponentStatus)
  const opponent = f.opponentName ?? 'the opponent'

  if (!f.matchup) {
    out.push(`This week's matchup: none is on the schedule for this user in week ${f.week}. Do not name an opponent.`)
  } else {
    const played = f.matchup.myScore !== 0 || f.matchup.opponentScore !== 0
    out.push(
      `This week's matchup: the user plays ${opponent}, shown as a ${them ?? 'team with an unknown role'}.` +
        (f.matchup.final
          ? ` It is final, ${f.matchup.myScore} to ${f.matchup.opponentScore} (user first).`
          : played
            ? ` Score so far ${f.matchup.myScore} to ${f.matchup.opponentScore} (user first); it is not final.`
            : ' No points are recorded yet.'),
    )
    if (!f.matchup.final) {
      if (me === 'survivor' && them === 'zombie') {
        out.push(f.lossToZombieInfects ? `Stakes: if the user loses to ${opponent} they become a Zombie.` : 'Stakes: in this league losing to a Zombie does not infect.')
      } else if (me === 'survivor' && them === 'whisperer') {
        out.push(f.lossToWhispererInfects ? `Stakes: if the user loses to ${opponent} they become a Zombie.` : 'Stakes: in this league losing to the Whisperer does not infect.')
      } else if (me === 'survivor' && them === 'survivor') {
        out.push(
          f.whispererHidden
            ? 'Stakes: two teams shown as Survivors. The Whisperer is secret in this league, so no Survivor opponent is proven safe. Say that about any opponent, and never suggest this one is or is not the Whisperer.'
            : 'Stakes: both are Survivors, so this game infects no one.',
        )
      } else if ((me === 'zombie' && f.lossToZombieInfects) || (me === 'whisperer' && f.lossToWhispererInfects)) {
        out.push(them === 'survivor' ? `Stakes: if the user beats ${opponent}, ${opponent} turns.` : `Stakes: ${opponent} is already infected, so this game turns no one.`)
      }
    }
  }

  const serums = f.readyItems.filter((i) => i.itemType.includes('serum')).length
  const weapons = f.enhanced ? f.readyItems.filter((i) => WEAPON_POINTS[i.itemType]) : []
  if (me === 'zombie') {
    const short = f.reviveSerums - serums
    out.push(
      short > 0
        ? `Serums: ${serums} of the ${f.reviveSerums} a Zombie needs to come back as a Survivor, ${short} short. A Zombie cannot use serums or weapons for points.`
        : `Serums: ${serums}, enough for the ${f.reviveSerums} a Zombie needs to come back as a Survivor. A Zombie cannot use serums or weapons for points.`,
    )
  } else if (me) {
    if (serums) {
      out.push(
        `Serums: ${serums} ready. Each adds 10 points to the user's own score this week, and only against a Zombie opponent, so they ${
          them === 'zombie' ? 'can be used in this matchup' : 'cannot be used in this matchup'
        }. Held serums also count toward the ${f.reviveSerums} needed to come back if the user is ever turned.`,
      )
    }
    if (weapons.length) {
      const held = weapons.map((i) => `${WEAPON_LABELS[i.itemType]} +${WEAPON_POINTS[i.itemType]}`).join(', ')
      out.push(
        `Weapons ready: ${held}. The two strongest apply on their own; nothing has to be used.` +
          (weapons.some((i) => i.itemType === 'weapon_bomb') ? ' A Bomb must be used by hand, once, and its +35 replaces the other weapons that week.' : ''),
      )
    }
    if (!serums && !weapons.length) out.push('Items: the user holds none that are ready this week.')
  }
  if (f.matchup && !f.matchup.final && me && me !== 'zombie' && (serums || weapons.length)) {
    out.push(when(f.itemLock, f.now, "Items lock when the user's last starter begins"))
  }
  if (me === 'whisperer' && f.enhanced) {
    out.push(
      `Ambushes left this season: ${f.ambushesLeft}. An ambush changes who plays whom this week and costs one.`,
      when(f.firstGame, f.now, 'Ambush must be used before the first game of the scoring period'),
    )
  }
  return out
}

/** The facts for a member with a team, or [] when there is no native week to describe. */
export async function loadZombieWeekFacts(leagueId: string, userId: string, now = new Date()): Promise<string[]> {
  const z = await prisma.zombieLeague.findUnique({
    where: { leagueId },
    select: { sport: true, season: true, status: true, currentWeek: true, experienceMode: true, hordeTakeoverWeek: true, whispererRecord: { select: { userId: true, ambushesRemaining: true } }, coWhisperers: { select: { userId: true, ambushesRemaining: true } } },
  })
  if (!z || !['active', 'in_progress'].includes(z.status) || z.currentWeek < 1) return []
  if (z.hordeTakeoverWeek != null && z.currentWeek > z.hordeTakeoverWeek) {
    return ['The Horde has taken over this league, so infections, items and ambushes have ended. Regular matchups continue.']
  }
  const week = z.currentWeek
  const mine = await prisma.roster.findFirst({ where: { leagueId, platformUserId: userId }, select: { id: true, redraftRosterId: true } })
  if (!mine) return []

  const [results, rosters, leagueTeams, zombieTeams, viewer, rules, config] = await Promise.all([
    loadNativeWeekResults(leagueId, week, z.season),
    prisma.roster.findMany({
      where: { leagueId },
      select: { id: true, platformUserId: true, playerData: true, redraftRoster: { select: { teamName: true, ownerName: true } } },
      orderBy: { id: 'asc' },
    }),
    prisma.leagueTeam.findMany({
      where: { leagueId },
      select: { id: true, teamName: true, ownerName: true, externalId: true, platformUserId: true, claimedByUserId: true },
    }),
    prisma.zombieLeagueTeam.findMany({ where: { leagueId }, select: { rosterId: true, status: true } }),
    resolveWhispererViewer(leagueId, userId),
    getZombieRulesForSport(z.sport),
    prisma.zombieLeagueConfig.findUnique({ where: { leagueId }, select: { infectionLossToZombie: true, infectionLossToWhisperer: true } }),
  ])
  if (!results) return []

  const myTeam = await prisma.zombieLeagueTeam.findUnique({
    where: { leagueId_rosterId: { leagueId, rosterId: mine.id } },
    select: { status: true, items: { where: { isUsed: false, isExpired: false } } },
  })
  const shown = viewer.canSee ? zombieTeams : redactStatusEntries(zombieTeams, viewer.identity)
  const matchup = pickMyMatchup(results, mine.id)
  const [itemLock, firstGame] = await Promise.all([
    mine.redraftRosterId ? lastStarterDeadline(prisma as never, mine.redraftRosterId, z.season, week, z.sport).catch(() => null) : Promise.resolve(null),
    trustedZombieWeekStart(z.sport, z.season, week).catch(() => null),
  ])
  const record = z.whispererRecord?.userId === userId ? z.whispererRecord : z.coWhisperers.find((r) => r.userId === userId)

  return describeZombieWeek({
    week,
    now,
    // The user's own role is never hidden from them.
    myStatus: myTeam?.status ?? null,
    matchup,
    opponentName: matchup ? zombieRosterDisplayNames(rosters, leagueTeams)[matchup.opponentRosterId] ?? null : null,
    opponentStatus: matchup ? shown.find((t) => t.rosterId === matchup.opponentRosterId)?.status ?? null : null,
    whispererHidden: !viewer.canSee,
    lossToZombieInfects: config?.infectionLossToZombie !== false,
    lossToWhispererInfects: config?.infectionLossToWhisperer !== false,
    enhanced: z.experienceMode !== 'simple',
    readyItems: (myTeam?.items ?? []).filter((item) => readyItem(item, week)),
    reviveSerums: rules.reviveThreshold,
    ambushesLeft: record?.ambushesRemaining ?? 0,
    itemLock,
    firstGame,
  })
}

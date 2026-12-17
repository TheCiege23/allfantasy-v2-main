/**
 * Salary Cap notifications (audit 2026-12, item 6e): contracts ending, the tag window, over the cap,
 * and the new cap year (expirations and rollover).
 *
 * Every sender here is best-effort: a notification that fails is logged and never undoes, blocks or
 * fails the cap action that triggered it. The callers wrap them in `.catch`.
 *
 * ONCE PER EVENT, WITHOUT A SCHEMA CHANGE. Over-the-cap is a state a team moves in and out of, so it is
 * tracked as alternating `SalaryCapEventLog` rows per team and cap year: `cap_over_alert` when it goes
 * over, `cap_over_cleared` when it is back under. A team is told once each time it crosses, however
 * often the check runs. The season-end notices are logged once per cap year the same way. The
 * dispatcher's `dedupePrefix` is a second guard against a doubled in-app row.
 *
 * Who is told: each team's manager (`rosterManagerKey`), the same person every other cap screen treats
 * as the owner, and only when that is an AllFantasy account. A league imported from another platform
 * keeps that platform's ids on teams nobody has claimed here; those teams are skipped, not "sent".
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'
import { rosterManagerKey } from '@/lib/league/rosterManager'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import { getEffectiveCap, getTotalCapHitForRoster } from './CapCalculationService'
import { isFranchiseTagWindowOpen } from './FranchiseTagService'
import { formatCapMoney } from './capMoney'
import { formatTagWindowEnd } from './tagWindow'
import { settleDueTenderOffers, type TenderNotice } from './TenderService'
import type { SalaryCapConfig } from './types'

type Db = Prisma.TransactionClient | typeof prisma

export const CAP_EVENT = {
  over: 'cap_over_alert',
  cleared: 'cap_over_cleared',
  expiring: 'cap_expiring_notice',
  windowClosing: 'cap_tag_window_closing_notice',
} as const

const ACTIVE = ['active', 'tagged', 'option_exercised']
const CATEGORY = 'league_announcements' as const
const DAY_MS = 86_400_000

type Team = { id: string; manager: string; name: string }

function capYearOf(config: SalaryCapConfig): number {
  return config.season ?? new Date().getFullYear()
}

function capHref(leagueId: string, tab: 'salary_cap' | 'cap_contracts' | 'cap_dashboard' = 'salary_cap') {
  return `/league/${encodeURIComponent(leagueId)}?tab=${tab}`
}

async function teamsOf(leagueId: string, db: Db): Promise<Team[]> {
  const rosters = await db.roster.findMany({
    where: { leagueId },
    select: { id: true, platformUserId: true, managerUserId: true, redraftRoster: { select: { teamName: true } } },
  })
  const keyed = rosters.flatMap((roster) => {
    const manager = rosterManagerKey(roster)
    return manager ? [{ roster, manager }] : []
  })
  const accounts = new Set((await db.userProfile.findMany({
    where: { userId: { in: [...new Set(keyed.map((k) => k.manager))] } }, select: { userId: true },
  })).map((p) => p.userId))
  return keyed.filter((k) => accounts.has(k.manager))
    .map(({ roster, manager }) => ({ id: roster.id, manager, name: roster.redraftRoster?.teamName?.trim() || 'Your team' }))
}

/** Names with salaries, the first few in full and the rest counted. */
function listContracts(rows: Array<{ playerName: string | null; playerId: string; salary: number }>, max = 4): string {
  const named = rows.slice(0, max).map((c) => `${c.playerName?.trim() || c.playerId} (${formatCapMoney(c.salary)})`)
  const more = rows.length - named.length
  return more > 0 ? `${named.join(', ')} and ${more} more` : named.join(', ')
}

async function send(input: {
  userId: string; leagueId: string; type: string; title: string; body: string
  href: string; label: string; dedupe: string; severity?: 'low' | 'medium' | 'high'
}) {
  await dispatchNotification({
    userIds: [input.userId],
    category: CATEGORY,
    productType: 'app',
    type: input.type,
    title: input.title,
    body: input.body,
    actionHref: input.href,
    actionLabel: input.label,
    leagueId: input.leagueId,
    meta: { leagueId: input.leagueId },
    severity: input.severity ?? 'medium',
    dedupePrefix: input.dedupe,
  })
}

type CapEventRow = { eventType: string; metadata: unknown; createdAt: Date }
const meta = (row: CapEventRow) => (row.metadata && typeof row.metadata === 'object' ? row.metadata as Record<string, unknown> : {})

/**
 * Over the cap / back under, per team, for one cap year. Alerts only on a change since the last alert,
 * so it is safe to call after every cap action and from the daily sweep.
 */
export async function syncOverCapAlerts(leagueId: string, capYearInput?: number, db: Db = prisma) {
  const config = await getSalaryCapConfig(leagueId, db)
  if (!config?.configId) return { alerted: 0, cleared: 0 }
  const capYear = capYearInput ?? capYearOf(config)
  const [teams, events] = await Promise.all([
    teamsOf(leagueId, db),
    db.salaryCapEventLog.findMany({
      where: { leagueId, configId: config.configId, eventType: { in: [CAP_EVENT.over, CAP_EVENT.cleared] } },
      orderBy: { createdAt: 'asc' },
      select: { eventType: true, metadata: true, createdAt: true },
    }),
  ])
  const lastState = new Map<string, string>()
  for (const event of events) {
    const m = meta(event)
    if (Number(m.capYear) === capYear && typeof m.rosterId === 'string') lastState.set(m.rosterId, event.eventType)
  }
  let alerted = 0
  let cleared = 0
  for (const team of teams) {
    const [charges, ledger] = await Promise.all([
      getTotalCapHitForRoster(config, team.id, capYear, db),
      db.salaryCapTeamLedger.findUnique({
        where: { configId_rosterId_capYear: { configId: config.configId, rosterId: team.id, capYear } },
        select: { rolloverUsed: true },
      }),
    ])
    const overBy = charges.totalCapHit + charges.deadMoneyHit - getEffectiveCap(config, capYear, ledger?.rolloverUsed ?? 0)
    const wasOver = lastState.get(team.id) === CAP_EVENT.over
    if (overBy > 0 && !wasOver) {
      await db.salaryCapEventLog.create({ data: { leagueId, configId: config.configId, eventType: CAP_EVENT.over,
        metadata: { rosterId: team.id, capYear, overBy } } })
      alerted++
      await send({
        userId: team.manager, leagueId, type: 'salary_cap_over_cap', severity: 'high',
        title: `Over the ${capYear} salary cap`,
        body: `${team.name} is ${formatCapMoney(overBy)} over the ${capYear} cap. Moves that add salary are refused until you are back under: cut or trade a contract to make room.`,
        href: capHref(leagueId, 'cap_dashboard'), label: 'See cap space',
        dedupe: `salary_cap_over:${leagueId}:${team.id}:${capYear}:${events.length + alerted + cleared}`,
      }).catch((error) => console.warn('[salary-cap] over-cap notification failed', error))
    } else if (overBy <= 0 && wasOver) {
      await db.salaryCapEventLog.create({ data: { leagueId, configId: config.configId, eventType: CAP_EVENT.cleared,
        metadata: { rosterId: team.id, capYear } } })
      cleared++
      await send({
        userId: team.manager, leagueId, type: 'salary_cap_back_under', severity: 'low',
        title: 'Back under the salary cap',
        body: `${team.name} is back under the ${capYear} cap. Moves that add salary work again.`,
        href: capHref(leagueId, 'cap_dashboard'), label: 'See cap space',
        dedupe: `salary_cap_under:${leagueId}:${team.id}:${capYear}:${events.length + alerted + cleared}`,
      }).catch((error) => console.warn('[salary-cap] back-under notification failed', error))
    }
  }
  return { alerted, cleared }
}

async function alreadyLogged(db: Db, config: SalaryCapConfig, eventType: string, match: Record<string, unknown>) {
  const rows = await db.salaryCapEventLog.findMany({
    where: { leagueId: config.leagueId, configId: config.configId, eventType },
    select: { eventType: true, metadata: true, createdAt: true },
  })
  // Older sweeps recorded empty imported leagues. Those receipts delivered no reminder.
  return rows.some(row => !(eventType === CAP_EVENT.expiring && meta(row).contracts === 0)
    && Object.entries(match).every(([key, value]) => meta(row)[key] === value))
}

/**
 * Once the season is over (the franchise tag window opens then), tell each manager which of their
 * contracts end this season, while there is still time to tag or extend them. Once per cap year.
 * Also, when the commissioner set a closing date for the window, a reminder in its last two days.
 */
export async function notifySeasonEndContracts(leagueId: string, now = new Date(), db: Db = prisma) {
  const config = await getSalaryCapConfig(leagueId, db)
  if (!config?.configId) return { expiring: 0, closing: 0 }
  const capYear = capYearOf(config)
  const league = await db.league.findUnique({ where: { id: leagueId }, select: { status: true, lifecycleState: true, settings: true } })
  // The window logic decides "the season is over"; with the tag off, ask the same question with it on.
  const seasonOver = isFranchiseTagWindowOpen({ ...config, franchiseTagEnabled: true, offseasonPhaseEndsAt: null }, league, now)
  if (!seasonOver) return { expiring: 0, closing: 0 }

  let expiring = 0
  let closing = 0
  const teams = await teamsOf(leagueId, db)
  const contracts = await db.playerContract.findMany({
    where: { leagueId, configId: config.configId, status: { in: ACTIVE } },
    select: { rosterId: true, playerId: true, playerName: true, salary: true, yearSigned: true, yearsTotal: true },
    orderBy: { salary: 'desc' },
  })
  const ending = contracts.filter((c) => c.yearSigned + c.yearsTotal - 1 === capYear)
  if (!ending.length) return { expiring: 0, closing: 0 }
  const tagOpen = isFranchiseTagWindowOpen(config, league, now)
  const options = [tagOpen ? 'franchise-tag one' : null, config.extensionsEnabled ? 'extend them' : null].filter(Boolean)
  const action = options.length ? ` You can ${options.join(' or ')} before the league renews.` : ' They leave your roster when the league renews.'

  if (!(await alreadyLogged(db, config, CAP_EVENT.expiring, { capYear }))) {
    await db.salaryCapEventLog.create({ data: { leagueId, configId: config.configId, eventType: CAP_EVENT.expiring,
      metadata: { capYear, contracts: ending.length } } })
    for (const team of teams) {
      const mine = ending.filter((c) => c.rosterId === team.id)
      if (!mine.length) continue
      expiring++
      await send({
        userId: team.manager, leagueId, type: 'salary_cap_contracts_expiring',
        title: mine.length === 1 ? 'A contract ends this season' : `${mine.length} contracts end this season`,
        body: `Ending after ${capYear}: ${listContracts(mine)}.${action}`,
        href: capHref(leagueId, 'cap_contracts'), label: 'See contracts',
        dedupe: `salary_cap_expiring:${leagueId}:${team.id}:${capYear}`,
      }).catch((error) => console.warn('[salary-cap] expiring notification failed', error))
    }
  }

  const endsAt = config.offseasonPhaseEndsAt
  if (tagOpen && endsAt && endsAt.getTime() > now.getTime() && endsAt.getTime() - now.getTime() <= 2 * DAY_MS &&
      !(await alreadyLogged(db, config, CAP_EVENT.windowClosing, { capYear, endsAt: endsAt.toISOString() }))) {
    await db.salaryCapEventLog.create({ data: { leagueId, configId: config.configId, eventType: CAP_EVENT.windowClosing,
      metadata: { capYear, endsAt: endsAt.toISOString() } } })
    const when = endsAt.toLocaleString('en-US', { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short' })
    for (const team of teams) {
      const mine = ending.filter((c) => c.rosterId === team.id)
      if (!mine.length) continue
      closing++
      await send({
        userId: team.manager, leagueId, type: 'salary_cap_tag_window_closing',
        title: 'Franchise tag window closing',
        body: `The tag window closes ${when}. Still ending after ${capYear}: ${listContracts(mine)}.`,
        href: capHref(leagueId, 'cap_contracts'), label: 'See contracts',
        dedupe: `salary_cap_tag_closing:${leagueId}:${team.id}:${endsAt.toISOString()}`,
      }).catch((error) => console.warn('[salary-cap] tag window notification failed', error))
    }
  }
  return { expiring, closing }
}

export type SalaryCapRenewalSummary = {
  leagueId: string
  closingYear: number
  nextYear: number
  expired: Array<{ rosterId: string; playerId: string; playerName: string | null; salary: number }>
  rollover: Array<{ rosterId: string; amount: number }>
}

/**
 * After the league renews into a new cap year: per manager, what expired, what rollover added, and
 * which contracts are now in their final season. Then the over-the-cap check for the new year.
 */
export async function notifySalaryCapRenewal(summary: SalaryCapRenewalSummary, db: Db = prisma) {
  const { leagueId, nextYear } = summary
  const config = await getSalaryCapConfig(leagueId, db)
  if (!config?.configId) return { notified: 0 }
  const teams = await teamsOf(leagueId, db)
  const finalYear = await db.playerContract.findMany({
    where: { leagueId, configId: config.configId, status: { in: ACTIVE } },
    select: { rosterId: true, playerId: true, playerName: true, salary: true, yearSigned: true, yearsTotal: true },
    orderBy: { salary: 'desc' },
  })
  let notified = 0
  for (const team of teams) {
    const expired = summary.expired.filter((c) => c.rosterId === team.id)
    const rollover = summary.rollover.find((r) => r.rosterId === team.id)?.amount ?? 0
    const lastSeason = finalYear.filter((c) => c.rosterId === team.id && c.yearSigned + c.yearsTotal - 1 === nextYear)
    const lines = [
      expired.length ? `${expired.length === 1 ? 'Expired' : `${expired.length} expired`}: ${listContracts(expired)}.` : null,
      rollover > 0 ? `Rollover added ${formatCapMoney(rollover)} to your ${nextYear} cap.` : null,
      lastSeason.length ? `In their final season: ${listContracts(lastSeason)}.` : null,
    ].filter(Boolean)
    if (!lines.length) continue
    notified++
    await send({
      userId: team.manager, leagueId, type: 'salary_cap_new_cap_year',
      title: `The ${nextYear} cap year has started`,
      body: lines.join(' '),
      href: capHref(leagueId, 'cap_dashboard'), label: 'See cap space',
      dedupe: `salary_cap_new_year:${leagueId}:${team.id}:${nextYear}`,
    }).catch((error) => console.warn('[salary-cap] new cap year notification failed', error))
  }
  await syncOverCapAlerts(leagueId, nextYear, db)
  return { notified }
}

/** Tell both teams what happened to a restricted free agent offer. Each offer and each outcome is told once. */
export async function notifyTender(leagueId: string, notice: TenderNotice, db: Db = prisma) {
  const teams = await teamsOf(leagueId, db)
  const owner = teams.find(t => t.id === notice.ownerRosterId)
  const bidder = teams.find(t => t.id === notice.offerRosterId)
  const [ownerName, bidderName] = [owner?.name ?? 'The other team', bidder?.name ?? 'Another team']
  const { kind, playerName: player } = notice
  const deal = `${formatCapMoney(notice.salary)} a season for ${notice.years} ${notice.years === 1 ? 'season' : 'seasons'}`
  const pick = notice.pickLabel ? ` You receive their ${notice.pickLabel}.` : ''
  const messages = {
    offered: [[owner, `Offer for ${player}`, `${bidderName} offered ${deal}. Match by ${notice.matchDeadline ? formatTagWindowEnd(notice.matchDeadline) : 'the deadline'} to keep ${player}.${notice.pickLabel ? ` If you do not, you receive their ${notice.pickLabel}.` : ''}`, 'high']],
    matched: [[bidder, `${player} stays put`, `${ownerName} matched your offer of ${deal}.`, 'medium']],
    moved: [[owner, `${player} has left your team`, `${bidderName} signed ${player} for ${deal}.${pick}`, 'high'],
      [bidder, `You signed ${player}`, `${player} joins you for ${deal}, starting next season.${notice.pickLabel ? ` Your ${notice.pickLabel} goes to ${ownerName}.` : ''}`, 'high']],
    offer_void: [[bidder, `Your offer for ${player} was cancelled`, `${player} stays on the tender with ${ownerName}.`, 'medium'],
      [owner, `The offer for ${player} was cancelled`, `${player} is still on your tender.`, 'medium']],
  } as const
  let sent = 0
  for (const [team, title, body, severity] of messages[kind]) {
    if (!team) continue
    sent++
    await send({ userId: team.manager, leagueId, type: `salary_cap_tender_${kind}`, title, body, severity,
      href: capHref(leagueId, 'cap_contracts'), label: 'See contracts',
      dedupe: `salary_cap_tender:${notice.tenderId}:${kind}:${notice.matchDeadline?.toISOString() ?? ''}:${team.id}`,
    }).catch((error) => console.warn('[salary-cap] tender notification failed', error))
  }
  return { sent }
}

/** The daily sweep, riding the commissioner cron. In every Salary Cap league, unanswered tender offers settle first, then both checks. */
export async function runSalaryCapNotificationSweep(input: { leagueId?: string; limit?: number; now?: Date } = {}, db: Db = prisma) {
  const configs = await db.salaryCapLeagueConfig.findMany({
    where: input.leagueId ? { leagueId: input.leagueId } : {},
    select: { leagueId: true },
    take: input.limit ?? 500,
  })
  const tally = { leagues: configs.length, overCap: 0, cleared: 0, expiring: 0, closing: 0, tenders: 0, failed: 0 }
  for (const { leagueId } of configs) {
    try {
      const settled = await settleDueTenderOffers(leagueId, input.now)
      tally.tenders += settled.notices.length
      tally.failed += settled.failed
      for (const notice of settled.notices) await notifyTender(leagueId, notice, db)
      const over = await syncOverCapAlerts(leagueId, undefined, db)
      const season = await notifySeasonEndContracts(leagueId, input.now ?? new Date(), db)
      tally.overCap += over.alerted
      tally.cleared += over.cleared
      tally.expiring += season.expiring
      tally.closing += season.closing
    } catch (error) {
      tally.failed++
      console.warn('[salary-cap] notification sweep failed for a league', leagueId, error)
    }
  }
  return tally
}

import { isBigBrotherLeagueLike } from '@/lib/big-brother/isBigBrotherLeagueLike'
import { prisma } from '@/lib/prisma'
import {
  GUILLOTINE_SETTINGS_KEY,
  CHOPPED_TEAM_TRADE_MESSAGE,
  TRADES_OFF_MESSAGE,
  guillotineSettingsBag as bag,
  readGuillotineTrades,
  tradesClosedMessage,
  tradesShouldBeClosed,
} from './guillotineTradeRules'

export * from './guillotineTradeRules'

/** A trade refused because a finished week's chop has not run yet (./chopBeforeWaivers.ts decides "pending"). */
export const chopPendingTradeMessage = (week: number) =>
  `Trades are paused until week ${week}'s chop lands. The team about to be chopped must not move players out first.`

/**
 * Trades in a Guilly league (owner's list, 2026-11-25: "trades close when N teams remain").
 *
 * Stored in `League.settings.guillotineSettings`, the object lib/league-trade-engine/tradeSettingsResolver.ts
 * has always read `tradesAllowed` from — and which nothing wrote, so every Guilly league was trade-free:
 *
 *   tradesAllowed            the commissioner's switch. Absent = off, as before.
 *   tradesCloseAtTeamsLeft   trades close once this many teams (or fewer) are left. Absent = never.
 *   tradesClosed             written by syncGuillotineTradeClose, never by a person: true while the teams alive
 *                            are at or under the line. The resolver is synchronous and cannot count teams, so the
 *                            count is taken where it changes (a chop, an undo, a save) and the answer kept here.
 *
 * Closing binds like the trade deadline: no new offer and no accept after it; a trade accepted before it may finish
 * its review. A chopped team never trades: its pending offers are cancelled by the chop, and a new offer or an
 * accept that involves it is refused.
 */

type Db = Pick<typeof prisma, 'roster' | 'guillotineRosterState'>

/** Teams alive: every roster without a chop record, the way the chop engine counts them. */
export async function countAliveTeams(leagueId: string, db: Db = prisma): Promise<number> {
  const [all, chopped] = await Promise.all([
    db.roster.count({ where: { leagueId } }),
    db.guillotineRosterState.count({ where: { leagueId, choppedAt: { not: null } } }),
  ])
  return all - chopped
}

/**
 * Make `tradesClosed` match the teams alive now. Run after a chop, after an undo and after the rules are saved;
 * idempotent, under the league row lock (League.settings has other writers). Returns whether trades are closed.
 */
export async function syncGuillotineTradeClose(leagueId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true, guillotineMode: true } })
    if (!row?.guillotineMode) return false
    const rules = readGuillotineTrades(row.settings)
    const closed = tradesShouldBeClosed(rules, await countAliveTeams(leagueId, tx))
    if (closed === rules.tradesClosed) return closed
    const settings = { ...((row.settings as Record<string, unknown> | null) ?? {}) }
    const g = { ...bag(settings) }
    if (closed) g.tradesClosed = true
    else delete g.tradesClosed
    await tx.league.update({ where: { id: leagueId }, data: { settings: { ...settings, [GUILLOTINE_SETTINGS_KEY]: g } as object } })
    return closed
  })
}

/**
 * After a week's chop: cancel the chopped teams' pending offers, then close trades if the field is now small
 * enough. Read from the chop records, so the engine's recovery branch finishes it the same way.
 */
export async function settleTradesAfterChop(leagueId: string, week: number): Promise<void> {
  const chopped = await prisma.guillotineRosterState.findMany({ where: { leagueId, choppedInPeriod: week, choppedAt: { not: null } }, select: { rosterId: true } })
  if (chopped.length) {
    const rosters = await prisma.roster.findMany({ where: { id: { in: chopped.map((c) => c.rosterId) } }, select: { redraftRosterId: true } })
    const { voidPendingRedraftTradesForRoster } = await import('@/lib/redraft/voidPendingTradesForElimination')
    for (const r of rosters) if (r.redraftRosterId) await voidPendingRedraftTradesForRoster(leagueId, r.redraftRosterId)
    // The league Trades tab's own offers (AfLeagueTrade) too: left alone they stayed "pending" in every inbox
    // and refused each click. Only offers nobody has accepted; claimed on that status so a settled trade is safe.
    const ids = chopped.map((c) => c.rosterId)
    await prisma.afLeagueTrade.updateMany({
      where: {
        leagueId,
        status: 'pending',
        OR: [
          { proposerRosterId: { in: ids } },
          { receiverRosterId: { in: ids } },
          { items: { some: { OR: [{ fromRosterId: { in: ids } }, { toRosterId: { in: ids } }] } } },
        ],
      },
      data: { status: 'cancelled', cancelledAt: new Date() },
    })
  }
  await syncGuillotineTradeClose(leagueId)
}

/**
 * Why a Guilly trade between these teams (redraft roster ids) cannot be offered or accepted now, or null. One league
 * read and out for every other league. `ignoreClosed`: a commissioner's approval forces past a closed window, as it
 * does past the deadline; it never makes a chopped team trade.
 */
export async function guillotineTradeRefusal(
  leagueId: string,
  redraftRosterIds: readonly string[],
  opts: { ignoreClosed?: boolean } = {},
): Promise<string | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { guillotineMode: true, settings: true, platform: true, leagueType: true, leagueVariant: true },
  })
  const ids = [...new Set(redraftRosterIds.filter(Boolean))]
  // Every season trade asks here, so an evicted Big Brother team is refused here too.
  if (isBigBrotherLeagueLike(league) && ids.length && await prisma.redraftRoster.count({ where: { leagueId, id: { in: ids }, isEliminated: true } })) {
    return 'A team in this trade was evicted from the house, so it can no longer trade.'
  }
  if (!league?.guillotineMode) return null
  if (ids.length) {
    const rosters = await prisma.roster.findMany({ where: { leagueId, redraftRosterId: { in: ids } }, select: { id: true } })
    const chopped = rosters.length
      ? await prisma.guillotineRosterState.count({ where: { leagueId, rosterId: { in: rosters.map((r) => r.id) }, choppedAt: { not: null } } })
      : 0
    if (chopped > 0) return CHOPPED_TEAM_TRADE_MESSAGE
  }
  const rules = readGuillotineTrades(league.settings)
  // The commissioner's trading switch (off unless set on). It refused nothing before 2026-12-02: only the trade
  // settings read honoured it, so an offer made around that read could still be sent and accepted. A commissioner's
  // approval does not reopen it; the commissioner turns the switch on instead.
  if (!rules.tradesAllowed) return TRADES_OFF_MESSAGE
  if (!opts.ignoreClosed && rules.tradesClosed) return tradesClosedMessage(rules.tradesCloseAtTeamsLeft)
  /*
   * 🛑 A FINISHED WEEK WHOSE CHOP HAS NOT RUN YET. The team that is about to be chopped is still "alive" until the
   * engine writes its chop, so without this it could trade its players away (or take a lopsided deal) in the window
   * between the week sealing and the chop landing — the same window waivers and free-agent adds are already held for
   * (chopBeforeWaivers.ts, immediateAddGate.ts). A commissioner's approval does NOT bypass it: the hold protects the
   * chop's outcome, it is short (it releases when the chop lands, and on its own once the chop is a week overdue),
   * and approving later loses nothing. Fails open, like the waiver gate: an unreadable chop state refuses nothing.
   */
  const { guillotineChopPendingForWaivers } = await import('./chopBeforeWaivers')
  const pending = await guillotineChopPendingForWaivers(leagueId, league)
  if (pending.hold) return chopPendingTradeMessage(pending.week)
  return null
}

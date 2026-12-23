import { prisma } from '@/lib/prisma'

/**
 * One change at a time to one chat message. Server only, so it is not in the `chat-core` barrel.
 *
 * A message keeps its poll votes, its reactions and its "edited", "deleted" and "closed" marks in
 * ONE JSON value (the older DM poll keeps them in the text). So a vote is: read the message, add the
 * vote, write all of it back. Two at once both read the same copy, and the second write erased the
 * first, with both people told it was saved. Measured 2026-12-23 against Postgres: twelve people
 * voting together left ONE vote, a reaction landing beside a vote erased it, and a vote in flight
 * re-opened a poll that had just been closed.
 *
 * `FOR UPDATE` makes the second change wait for the first to finish, and `work` then reads what the
 * first one wrote. Everything that writes a message's JSON has to come through here: one writer
 * that does not can still erase the others.
 *
 * ⚠ Inside `work`, READ THE MESSAGE AGAIN and use `tx` for every query. A copy read before the turn
 * began is the bug itself, and a query on the shared client waits for a second connection while this
 * one is held.
 */
export type MessageStore = 'league' | 'thread' | 'bracket'

/** The transaction's client. Loose for the same reason its callers cast `prisma`: these are JSON rows. */
export type MessageTx = any

/** Long enough for a whole league to vote in the same second; a turn itself is two short queries. */
const TURN = { maxWait: 10_000, timeout: 10_000 }

export async function takeMessageTurn<T>(
  store: MessageStore,
  messageId: string,
  work: (tx: MessageTx) => Promise<T>,
): Promise<T> {
  return (prisma as any).$transaction(async (tx: MessageTx) => {
    /* Table names cannot be bound parameters, so each is written out rather than built from input. */
    if (store === 'league') {
      await tx.$queryRaw`SELECT id FROM league_chat_messages WHERE id = ${messageId} FOR UPDATE`
    } else if (store === 'thread') {
      await tx.$queryRaw`SELECT id FROM platform_chat_messages WHERE id = ${messageId} FOR UPDATE`
    } else {
      await tx.$queryRaw`SELECT id FROM bracket_league_messages WHERE id = ${messageId} FOR UPDATE`
    }
    return work(tx)
  }, TURN)
}

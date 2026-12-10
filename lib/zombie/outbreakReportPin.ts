import type { Prisma } from '@prisma/client'

export const OUTBREAK_PIN_PREFIX = 'outbreak-report-pin:'

/**
 * Pin this week's Outbreak Report and unpin every earlier one in the same transaction, so a
 * league chat only ever has the latest report pinned. Re-running for the same message is a no-op.
 */
export async function pinOutbreakReport(tx: Prisma.TransactionClient, input: { leagueId: string; userId: string; messageId: string; week: number }) {
  const { leagueId, userId, messageId, week } = input
  const pinId = OUTBREAK_PIN_PREFIX + messageId
  await tx.leagueChatMessage.deleteMany({
    where: { leagueId, type: 'pin', id: { startsWith: OUTBREAK_PIN_PREFIX, not: pinId } },
  })
  await tx.leagueChatMessage.upsert({
    where: { id: pinId },
    create: { id: pinId, leagueId, userId, type: 'pin',
      message: JSON.stringify({ messageId, snippet: 'Week ' + week + ' Outbreak Report' }) },
    update: {},
  })
}

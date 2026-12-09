import type { Prisma } from '@prisma/client'

export async function pinOutbreakReport(tx: Prisma.TransactionClient, input: { leagueId: string; userId: string; messageId: string; week: number }) {
  const { leagueId, userId, messageId, week } = input
  await tx.leagueChatMessage.upsert({
    where: { id: 'outbreak-report-pin:' + messageId },
    create: { id: 'outbreak-report-pin:' + messageId, leagueId, userId, type: 'pin',
      message: JSON.stringify({ messageId, snippet: 'Week ' + week + ' Outbreak Report' }) },
    update: {},
  })
}

/**
 * Retry only a Prisma write conflict or deadlock that rolled back the transaction.
 * Callers must repeat the entire transaction, including its session and lease checks.
 * Unknown commit outcomes and exhausted conflicts go to the durable recovery journal.
 */
export async function retryDraftTransaction<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      if (attempt >= 3 || (error as { code?: string } | null)?.code !== 'P2034') throw error
      await new Promise(resolve => setTimeout(resolve, 20 * attempt + Math.floor(Math.random() * 20)))
    }
  }
}

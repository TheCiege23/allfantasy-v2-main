import type { Prisma, PrismaClient } from '@prisma/client'
import { createActorContext } from './actorContext'

/** Only for the disposable PostgreSQL pilot and offline Sleeper import rehearsal. */
export async function createLocalPirateFixture(
  db: PrismaClient,
  identity: { tenantId: string; userId: string },
  data: Omit<Prisma.LeagueUncheckedCreateInput, 'tenantId' | 'userId'>,
) {
  const target = new URL(process.env.PIRATE_LOCAL_TEST_DATABASE_URL ?? 'https://invalid')
  if (target.protocol !== 'postgresql:' || target.host !== '127.0.0.1:57942' ||
      target.username !== 'pirateqa' || !/^\/pirate_pilot(?:_\d+)?$/.test(target.pathname) ||
      target.search || target.hash || process.env.DIRECT_URL !== target.href) {
    throw new Error('Expected the disposable local Pirate database')
  }
  const actor = createActorContext({ ...identity, actorLabel: 'Local Pirate fixture' })
  if (!actor.ok) throw new Error('Missing Pirate fixture actor')
  const { tenantId, userId } = actor.value
  return db.$transaction(async tx => {
    const [connection] = await tx.$queryRaw<{ db: string; role: string }[]>`SELECT current_database() AS db, current_user AS role`
    if (connection?.db !== target.pathname.slice(1) || connection.role !== target.username) {
      throw new Error('Pirate fixture database mismatch')
    }
    await tx.tenant.findFirstOrThrow({ where: { id: tenantId, name: 'Pirate local only' }, select: { id: true } })
    await tx.appUser.findFirstOrThrow({ where: { id: userId, email: { endsWith: '@example.invalid' } }, select: { id: true } })
    return tx.league.create({ data: { ...data, tenantId, userId } })
  })
}

import { prisma } from '@/lib/prisma'

export type PlayerCardContract = {
  salary: number
  season: number
  yearsRemaining: number
  expiresAfter: number
  rookie: boolean
  franchiseTagged: boolean
  /** Next season's tag, or the rookie option when `option` is set. */
  scheduledTag: { season: number; salary: number; option?: true } | null
}

/** League membership and player identity are already resolved by the card loader. */
export async function loadPlayerCardContract(args: {
  leagueId: string
  configId: string
  season: number
  playerIds: Array<string | null | undefined>
  rosterIds: Array<string | null | undefined>
}): Promise<PlayerCardContract | null> {
  const playerIds = [...new Set(args.playerIds.filter((v): v is string => !!v))]
  const rosterIds = [...new Set(args.rosterIds.filter((v): v is string => !!v))]
  if (!playerIds.length) return null
  const rows = await prisma.playerContract.findMany({
    where: {
      leagueId: args.leagueId, configId: args.configId, playerId: { in: playerIds },
      ...(rosterIds.length ? { rosterId: { in: rosterIds } } : {}),
      status: { in: ['active', 'tagged', 'option_exercised'] },
    },
    select: { rosterId: true, salary: true, yearSigned: true, yearsTotal: true, status: true, source: true, metadata: true },
  })
  const current = rows.filter(row => row.yearSigned <= args.season && row.yearSigned + row.yearsTotal > args.season)
  if (current.length !== 1) return null
  const [contract] = current
  const expiresAfter = contract.yearSigned + contract.yearsTotal - 1
  const metadata = contract.metadata as { rookieDraft?: boolean; draftPickOverall?: number } | null
  const scheduled = rows.filter(row => (row.status === 'tagged' || row.status === 'option_exercised') && row.rosterId === contract.rosterId && row.yearSigned === expiresAfter + 1)
  return {
    salary: contract.salary, season: args.season, yearsRemaining: expiresAfter - args.season + 1, expiresAfter,
    rookie: contract.source === 'rookie_draft' && (metadata?.rookieDraft ?? metadata?.draftPickOverall == null),
    franchiseTagged: contract.status === 'tagged',
    scheduledTag: scheduled.length === 1 ? { season: scheduled[0].yearSigned, salary: scheduled[0].salary,
      ...(scheduled[0].status === 'option_exercised' ? { option: true as const } : {}) } : null,
  }
}

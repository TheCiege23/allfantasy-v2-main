/**
 * An in-memory native Guilly league for the chopped-team join tests (2026-12-15): just enough of the Prisma
 * client for `assignLeagueSeat`, `claimPlaceholderRoster` and the join routes to run for real against it. Each
 * table counts its reads so a control can prove a league that is not a Guilly league never touches the chop
 * tables.
 */
export type Row = Record<string, any>

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'NOT') return !matches(row, cond as Row)
    if (key === 'OR') return (cond as Row[]).some((alt) => matches(row, alt))
    if (key === 'leagueId_userId') return row.leagueId === cond.leagueId && row.userId === cond.userId
    if (key === 'leagueId_externalId') return row.leagueId === cond.leagueId && row.externalId === cond.externalId
    if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
      if ('in' in cond) return (cond.in as unknown[]).includes(row[key])
      if ('not' in cond) return (row[key] ?? null) !== cond.not
    }
    return row[key] === cond
  })
}

export function table(rows: Row[]) {
  const sorted = (hit: Row[], orderBy?: Row) => {
    const [field, dir] = Object.entries(orderBy ?? {})[0] ?? []
    if (!field) return hit
    return [...hit].sort((a, b) => (dir === 'desc' ? -1 : 1) * (+a[field] - +b[field]))
  }
  return {
    rows,
    reads: 0,
    findUnique: async ({ where }: { where: Row }) => rows.find((r) => matches(r, where)) ?? null,
    async findFirst({ where, orderBy }: { where?: Row; orderBy?: Row }) {
      this.reads += 1
      return sorted(rows.filter((r) => matches(r, where)), orderBy)[0] ?? null
    },
    async findMany({ where }: { where?: Row } = {}) {
      this.reads += 1
      return rows.filter((r) => matches(r, where))
    },
    update: async ({ where, data }: { where: Row; data: Row }) => {
      const row = rows.find((r) => matches(r, where))
      if (!row) throw new Error(`no row for ${JSON.stringify(where)}`)
      Object.assign(row, data)
      return row
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const hit = rows.filter((r) => matches(r, where))
      hit.forEach((r) => Object.assign(r, data))
      return { count: hit.length }
    },
    deleteMany: async ({ where }: { where: Row }) => {
      const keep = rows.filter((r) => !matches(r, where))
      const count = rows.length - keep.length
      rows.splice(0, rows.length, ...keep)
      return { count }
    },
    upsert: async ({ where, create, update }: { where: Row; create: Row; update: Row }) => {
      const row = rows.find((r) => matches(r, where))
      if (row) return Object.assign(row, update)
      rows.push({ ...create })
      return create
    },
  }
}

export const SEASON_START = new Date('2026-09-01T00:00:00Z')
export const CHOP_DAY = new Date('2026-10-06T08:00:00Z')

/**
 * A four-team league three weeks into its season: the commissioner holds team 1 and teams 2, 3 and 4 are open.
 * Nothing is chopped until a test chops it.
 */
export function league(flags: Row = {}) {
  const db = {
    league: table([{
      id: 'G', platform: 'manual', userId: 'commish', settings: {},
      guillotineMode: true, leagueType: 'guillotine', leagueVariant: null, survivorMode: false, ...flags,
    }]),
    appUser: table([
      { id: 'commish', username: 'commish' },
      { id: 'amy', username: 'amy' },
      { id: 'ben', username: 'ben' },
    ]),
    userProfile: table([{ userId: 'amy', displayName: 'Amy' }, { userId: 'ben', displayName: 'Ben' }]),
    roster: table([
      { id: 'r1', leagueId: 'G', platformUserId: 'commish', redraftRosterId: 'rr1', playerData: {}, settings: {} },
      ...[2, 3, 4].map((n) => ({
        id: `r${n}`,
        leagueId: 'G',
        platformUserId: `open-slot-G-${n}`,
        redraftRosterId: `rr${n}`,
        playerData: { foundation: { slotNumber: n, openTeam: true } },
        settings: { openSlot: true, aiManaged: false },
      })),
    ]),
    leagueTeam: table([
      { id: 't1', leagueId: 'G', externalId: 'r1', claimedByUserId: 'commish', platformUserId: 'commish', isCommissioner: true, isCoCommissioner: false, role: 'commissioner', isOrphan: false, teamName: "Commish's Team" },
      ...[2, 3, 4].map((n) => ({
        id: `t${n}`, leagueId: 'G', externalId: `r${n}`, claimedByUserId: null, platformUserId: `open-slot-G-${n}`,
        isCommissioner: false, isCoCommissioner: false, role: 'member', isOrphan: true, teamName: `Open Team ${n}`, ownerName: `Open Team ${n}`,
      })),
    ]),
    leagueEntrySlot: table([1, 2, 3, 4].map((n) => ({ id: `s${n}`, leagueId: 'G', slotNumber: n, rosterId: `r${n}`, status: n === 1 ? 'FILLED' : 'OPEN' }))),
    redraftLeagueMember: table([{ leagueId: 'G', userId: 'commish', role: 'COMMISSIONER', teamNumber: 1 }]),
    draftSession: table([{ id: 'draft', leagueId: 'G', status: 'completed', slotOrder: [] }]),
    redraftSeason: table([{ id: 'S', leagueId: 'G', status: 'active', createdAt: SEASON_START }]),
    redraftRoster: table([
      { id: 'rr1', leagueId: 'G', seasonId: 'S', ownerId: 'commish', ownerName: 'Commish', isEliminated: false },
      ...[2, 3, 4].map((n) => ({ id: `rr${n}`, leagueId: 'G', seasonId: 'S', ownerId: `open-slot-G-${n}`, ownerName: `Open Team ${n}`, isEliminated: false })),
    ]),
    guillotineRosterState: table([]),
    // A new manager's seat drops what Chimmy left waiting for the team; nothing is waiting here.
    waiverClaim: table([]),
    afLeagueTrade: table([]),
  }
  return db as any
}

/** What a chop writes for a team: the engine's own state row and the season roster's flag. */
export function chop(db: any, n: number, at: Date = CHOP_DAY) {
  db.guillotineRosterState.rows.push({ leagueId: 'G', rosterId: `r${n}`, choppedAt: at, choppedInPeriod: 3 })
  db.redraftRoster.rows.find((r: Row) => r.id === `rr${n}`).isEliminated = true
}

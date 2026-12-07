/**
 * A small in-memory stand-in for the Prisma client, for tests that should run real seat/renewal code end to end and
 * then read the resulting rows. It understands what those paths use: equality, `{ in }`, `{ startsWith }`, compound
 * unique keys (`leagueId_season: { … }`), `include` of a league's `teams` / `rosters`, and a season roster's `season`.
 * Ordering, `select` and `take` are ignored — every row comes back whole.
 */
type Row = Record<string, any>

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'OR') return (cond as Row[]).some((w) => matches(row, w))
    if (key === 'NOT') return !matches(row, cond as Row)
    const value = row[key]
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      if ('in' in cond) return (cond.in as unknown[]).includes(value)
      if ('startsWith' in cond) return typeof value === 'string' && value.startsWith(cond.startsWith)
      if ('gt' in cond) return value > cond.gt
      if ('not' in cond) return value !== cond.not
      // A compound unique key: its parts are columns of the row.
      if (!(key in row)) return matches(row, cond as Row)
    }
    return value === cond
  })
}

export function makeMemoryDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = JSON.parse(JSON.stringify(seed))
  const writes: string[] = []
  let nextId = 1

  const hydrate = (name: string, row: Row, include?: Row): Row => {
    const out: Row = { ...row }
    if (name === 'redraftRoster') out.season = (tables.redraftSeason ?? []).find((s) => s.id === row.seasonId) ?? null
    if (name === 'league' && include) {
      if (include.teams) out.teams = (tables.leagueTeam ?? []).filter((t) => t.leagueId === row.id).map((t) => ({ ...t }))
      if (include.rosters) out.rosters = (tables.roster ?? []).filter((r) => r.leagueId === row.id).map((r) => ({ ...r }))
      if (include.waiverSettings) out.waiverSettings = null
    }
    return out
  }

  const model = (name: string) => {
    tables[name] ??= []
    const rows = () => tables[name]!
    const find = (where?: Row) => rows().find((x) => matches(x, where))
    const add = (data: Row) => {
      const row = { id: `${name}-${nextId++}`, ...data }
      rows().push(row)
      writes.push(name + ".create")
      return { ...row }
    }
    return {
      findUniqueOrThrow: async ({ where, include }: Row) => {
        const row = find(where)
        if (!row) throw new Error(name + '.findUniqueOrThrow: no matching row')
        return hydrate(name, row, include)
      },
      findUnique: async ({ where, include }: Row) => { const r = find(where); return r ? hydrate(name, r, include) : null },
      findFirst: async ({ where, include }: Row = {}) => { const r = find(where); return r ? hydrate(name, r, include) : null },
      findMany: async ({ where }: Row = {}) => rows().filter((x) => matches(x, where)).map((r) => hydrate(name, r)),
      count: async ({ where }: Row = {}) => rows().filter((x) => matches(x, where)).length,
      create: async ({ data }: Row) => add(data),
      createMany: async ({ data, skipDuplicates }: Row) => {
        const entries: Row[] = Array.isArray(data) ? data : [data]
        let count = 0
        for (const entry of entries) {
          const duplicateSeason = name === 'redraftSeason' && find({ leagueId: entry.leagueId, season: entry.season })
          if (skipDuplicates && duplicateSeason) continue
          add(entry)
          count++
        }
        return { count }
      },
      update: async ({ where, data }: Row) => {
        const r = find(where)
        if (!r) throw new Error(`${name}.update: no row for ${JSON.stringify(where)}`)
        Object.assign(r, data); writes.push(`${name}.update`); return { ...r }
      },
      updateMany: async ({ where, data }: Row) => {
        const hit = rows().filter((x) => matches(x, where)); hit.forEach((r) => Object.assign(r, data))
        if (hit.length) writes.push(`${name}.updateMany`); return { count: hit.length }
      },
      deleteMany: async ({ where }: Row = {}) => {
        const keep = rows().filter((x) => !matches(x, where)); const count = rows().length - keep.length
        tables[name] = keep; if (count) writes.push(`${name}.deleteMany`); return { count }
      },
      upsert: async ({ where, create, update }: Row) => {
        const r = find(where)
        if (r) { Object.assign(r, update); writes.push(`${name}.upsert`); return { ...r } }
        const row = { id: `${name}-${nextId++}`, ...create }; rows().push(row); writes.push(`${name}.upsert`); return { ...row }
      },
    }
  }

  const db: any = new Proxy({} as Row, {
    get: (_t, prop: string) => (prop === '$transaction' ? (cb: (tx: unknown) => unknown) => cb(db) : model(prop)),
  })
  return { db, tables, writes }
}

/** The four columns `resolveLeagueMembership` proves membership by (lib/league-access.ts). */
export function isLeagueMember(tables: Record<string, Row[]>, leagueId: string, userId: string): boolean {
  return (
    (tables.league ?? []).some((l) => l.id === leagueId && l.userId === userId) ||
    (tables.redraftLeagueMember ?? []).some((m) => m.leagueId === leagueId && m.userId === userId) ||
    (tables.roster ?? []).some((r) => r.leagueId === leagueId && (r.platformUserId === userId || r.managerUserId === userId)) ||
    (tables.leagueTeam ?? []).some((t) => t.leagueId === leagueId && t.claimedByUserId === userId)
  )
}

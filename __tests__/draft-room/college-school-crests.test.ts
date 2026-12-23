/**
 * A college prospect's school crest in a devy or C2C league's draft pool.
 *
 * Measured on production 2026-12-23: the pool looked stored crests up by the DRAFT's sport, so a
 * prospect's school was matched against NBA or NFL clubs. 0 of 361 basketball schools and 0 of 51
 * football schools resolved, and every prospect's avatar showed three letters cut from his school's
 * name ("UCO", "NOR", "ST."). The crests were stored all along, under the college sport: 51 of 51
 * football schools in `SportsTeam`, and 359 of 361 basketball schools through the team identity
 * tables, which keep ESPN's display name ("Tennessee Volunteers") — the name the prospect pool stores.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sportsTeamFindMany = vi.fn()
const identityFindMany = vi.fn()
const teamFindMany = vi.fn()
const imageFindMany = vi.fn()
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsTeam: { findMany: (...args: unknown[]) => sportsTeamFindMany(...args) },
    teamProviderIdentity: { findMany: (...args: unknown[]) => identityFindMany(...args) },
    team: { findMany: (...args: unknown[]) => teamFindMany(...args) },
    teamImage: { findMany: (...args: unknown[]) => imageFindMany(...args) },
  },
}))

import { normalizeDraftPlayer } from '@/lib/draft-sports-models/normalize-draft-player'
import {
  applyStoredTeamLogos,
  buildSchoolIdentityLogoResolver,
  buildTeamLogoResolver,
  clearCollegeSchoolLogoCache,
  isCollegeDraftEntry,
  loadCollegeSchoolLogoResolver,
} from '@/lib/draft-room/draftPoolTeamLogos'

const TENN = 'https://r2.thesportsdb.com/images/media/team/badge/tennessee.png'
const CONN = 'https://r2.thesportsdb.com/images/media/team/badge/uconn.png'
const TEXAS = 'https://a.espncdn.com/i/teamlogos/ncaa/500/251.png'
const GRIZZLIES = 'https://r2.thesportsdb.com/images/media/team/badge/grizzlies.png'

const day = (n: number) => new Date(Date.UTC(2026, 9, n))

describe('buildSchoolIdentityLogoResolver', () => {
  const names = [
    { teamId: 't-tenn', name: 'Tennessee Volunteers' },
    { teamId: 't-tenn', name: 'University of Tennessee' },
    { teamId: 't-conn', name: 'UConn Huskies' },
    { teamId: 't-texas', name: 'Texas Longhorns' },
    { teamId: 't-texas', name: 'Texas' },
  ]
  const logos = [
    { teamId: 't-tenn', url: TENN, isPrimary: true, fetchedAt: day(13) },
    { teamId: 't-conn', url: CONN, isPrimary: true, fetchedAt: day(13) },
    { teamId: 't-texas', url: TEXAS, isPrimary: true, fetchedAt: day(13) },
  ]
  const resolve = buildSchoolIdentityLogoResolver(names, logos)

  it("finds a school by the provider's own display name", () => {
    expect(resolve('Tennessee Volunteers')).toBe(TENN)
    expect(resolve('UConn Huskies')).toBe(CONN)
    expect(resolve('University of Tennessee')).toBe(TENN)
  })

  it('ignores case and stray spacing, and nothing else', () => {
    expect(resolve('  tennessee   VOLUNTEERS ')).toBe(TENN)
    expect(resolve('Tennessee Vols')).toBeNull()
    expect(resolve('Tennessee')).toBeNull()
  })

  it('never cuts a name down to a shorter school', () => {
    // Word by word this arrives at "Texas", which is a different school with a crest of its own.
    expect(resolve('Texas A&M-Corpus Christi Islanders')).toBeNull()
    expect(resolve('Texas State Bobcats')).toBeNull()
    expect(resolve('Texas')).toBe(TEXAS)
  })

  it('answers nothing for a name two different teams carry', () => {
    const shared = buildSchoolIdentityLogoResolver(
      [
        { teamId: 't-miami-fl', name: 'Miami' },
        { teamId: 't-miami-oh', name: 'Miami' },
        { teamId: 't-miami-fl', name: 'Miami Hurricanes' },
      ],
      [
        { teamId: 't-miami-fl', url: 'https://example.test/fl.png', isPrimary: true },
        { teamId: 't-miami-oh', url: 'https://example.test/oh.png', isPrimary: true },
      ],
    )
    expect(shared('Miami')).toBeNull()
    expect(shared('Miami Hurricanes')).toBe('https://example.test/fl.png')
  })

  it("takes a team's primary logo, else its most recently fetched one", () => {
    const picks = buildSchoolIdentityLogoResolver(
      [
        { teamId: 'a', name: 'Alpha State' },
        { teamId: 'b', name: 'Beta Tech' },
      ],
      [
        { teamId: 'a', url: 'https://example.test/a-new.png', isPrimary: false, fetchedAt: day(20) },
        { teamId: 'a', url: 'https://example.test/a-primary.png', isPrimary: true, fetchedAt: day(1) },
        { teamId: 'b', url: 'https://example.test/b-old.png', isPrimary: false, fetchedAt: day(1) },
        { teamId: 'b', url: 'https://example.test/b-new.png', isPrimary: false, fetchedAt: day(20) },
        { teamId: 'b', url: 'https://example.test/b-undated.png' },
      ],
    )
    expect(picks('Alpha State')).toBe('https://example.test/a-primary.png')
    expect(picks('Beta Tech')).toBe('https://example.test/b-new.png')
  })

  it('skips rows that cannot be a crest', () => {
    const sparse = buildSchoolIdentityLogoResolver(
      [
        { teamId: 'a', name: 'Alpha State' },
        { teamId: null, name: 'Nobody' },
        { teamId: 'c', name: null },
        { teamId: 'd', name: 'Delta' },
      ],
      [
        { teamId: 'a', url: '/local/path.png', isPrimary: true },
        { teamId: null, url: 'https://example.test/orphan.png', isPrimary: true },
        { teamId: 'd', url: null, isPrimary: true },
      ],
    )
    expect(sparse('Alpha State')).toBeNull()
    expect(sparse('Nobody')).toBeNull()
    expect(sparse('Delta')).toBeNull()
    expect(sparse('')).toBeNull()
    expect(sparse(null)).toBeNull()
    expect(sparse(undefined)).toBeNull()
  })
})

describe('isCollegeDraftEntry', () => {
  it('is a devy row or a college-pool row, and never a pro', () => {
    expect(isCollegeDraftEntry({ isDevy: true })).toBe(true)
    expect(isCollegeDraftEntry({ poolType: 'college' })).toBe(true)
    expect(isCollegeDraftEntry({ poolType: 'pro' })).toBe(false)
    expect(isCollegeDraftEntry({ isDevy: false })).toBe(false)
    expect(isCollegeDraftEntry({})).toBe(false)
  })
})

describe('applyStoredTeamLogos with the college sport', () => {
  const prospect = (school: string, extra: Record<string, unknown> = {}) =>
    normalizeDraftPlayer({ name: 'Prospect One', position: 'G', team: school, school, isDevy: true, ...extra } as never, 'NBA' as never)
  const pro = (team: string) =>
    normalizeDraftPlayer({ name: 'Pro One', position: 'PG', team, poolType: 'pro' } as never, 'NBA' as never)

  const proLogos = buildTeamLogoResolver([
    { externalId: '1', name: 'Memphis Grizzlies', shortName: 'MEM', city: 'Memphis', logo: GRIZZLIES, source: 'thesportsdb' },
  ])
  const collegeLogos = buildSchoolIdentityLogoResolver(
    [
      { teamId: 't-tenn', name: 'Tennessee Volunteers' },
      { teamId: 't-hou', name: 'Houston' },
    ],
    [
      { teamId: 't-tenn', url: TENN, isPrimary: true },
      { teamId: 't-hou', url: 'https://example.test/houston-cougars.png', isPrimary: true },
    ],
  )

  it("gives a prospect his school's crest and a pro his club's", () => {
    const [p, m] = applyStoredTeamLogos([prospect('Tennessee Volunteers'), pro('Memphis Grizzlies')], proLogos, collegeLogos)
    expect(p.display.assets.teamLogoUrl).toBe(TENN)
    expect(p.display.team?.logoUrl).toBe(TENN)
    expect(p.display.assets.teamLogoFallbackUsed).toBe(false)
    expect(m.display.assets.teamLogoUrl).toBe(GRIZZLIES)
  })

  it('never asks the college sport about a pro', () => {
    const asked = vi.fn(collegeLogos)
    // "Houston" is a school the college sport knows. A pro row carrying that string keeps what it had.
    const before = pro('Houston')
    const [after] = applyStoredTeamLogos([pro('Houston')], proLogos, asked)
    expect(asked).not.toHaveBeenCalled()
    expect(after.display.assets.teamLogoUrl).toBe(before.display.assets.teamLogoUrl)
    expect(after.display.assets.teamLogoUrl).not.toBe('https://example.test/houston-cougars.png')
  })

  it("prefers the school's crest when the draft sport also answers for that name", () => {
    const draftSportAlsoKnows = buildTeamLogoResolver([
      { externalId: '5', name: 'Tennessee Volunteers', shortName: null, city: null, logo: 'https://example.test/not-the-school.png', source: 'thesportsdb' },
    ])
    const [p] = applyStoredTeamLogos([prospect('Tennessee Volunteers')], draftSportAlsoKnows, collegeLogos)
    expect(p.display.assets.teamLogoUrl).toBe(TENN)
  })

  it("falls back to the draft sport's lookup when the college sport has no crest", () => {
    const draftSportKnows = buildTeamLogoResolver([
      { externalId: '9', name: 'Lindenwood Lions', shortName: null, city: null, logo: 'https://example.test/lindenwood.png', source: 'thesportsdb' },
    ])
    const [p] = applyStoredTeamLogos([prospect('Lindenwood Lions')], draftSportKnows, collegeLogos)
    expect(p.display.assets.teamLogoUrl).toBe('https://example.test/lindenwood.png')
  })

  it('leaves a prospect as he was when neither knows his school', () => {
    const before = prospect('Queens University Royals')
    const [after] = applyStoredTeamLogos([prospect('Queens University Royals')], proLogos, collegeLogos)
    expect(after.display.assets.teamLogoUrl).toBe(before.display.assets.teamLogoUrl)
  })

  it('treats a C2C college-pool row as a prospect', () => {
    const row = normalizeDraftPlayer(
      { name: 'Campus Two', position: 'F', team: 'Tennessee Volunteers', poolType: 'college' } as never,
      'NBA' as never,
    )
    const [p] = applyStoredTeamLogos([row], proLogos, collegeLogos)
    expect(p.display.assets.teamLogoUrl).toBe(TENN)
  })

  it("reads the school when the row's team is something else", () => {
    const [p] = applyStoredTeamLogos([prospect('Tennessee Volunteers', { team: 'MEM' })], () => null, collegeLogos)
    expect(p.team).toBe('MEM')
    expect(p.display.assets.teamLogoUrl).toBe(TENN)
  })

  it('looks a prospect up as before when no college resolver is passed', () => {
    const before = prospect('Tennessee Volunteers')
    const [after] = applyStoredTeamLogos([prospect('Tennessee Volunteers')], proLogos)
    expect(after.display.assets.teamLogoUrl).toBe(before.display.assets.teamLogoUrl)
    expect(after.display.assets.teamLogoUrl).not.toBe(TENN)
  })

  it('replaces the assets object instead of writing into a shared one', () => {
    const row = prospect('Tennessee Volunteers')
    const shared = row.display.assets
    const sharedUrl = shared.teamLogoUrl
    applyStoredTeamLogos([row], proLogos, collegeLogos)
    expect(row.display.assets).not.toBe(shared)
    expect(shared.teamLogoUrl).toBe(sharedUrl)
  })
})

describe('loadCollegeSchoolLogoResolver', () => {
  const sportsTeamRows = [
    { externalId: '1', name: 'Tennessee', shortName: 'Tennessee Volunteers', city: 'Knoxville, Tennessee', logo: 'https://example.test/sportsteam-tenn.png', source: 'thesportsdb' },
    { externalId: '2', name: 'Alabama', shortName: null, city: null, logo: 'https://example.test/alabama.png', source: 'cfbd' },
  ]
  const identityRows = [
    { teamId: 't-tenn', displayName: 'Tennessee Volunteers' },
    { teamId: 't-conn', displayName: 'UConn Huskies' },
  ]
  const teamRows = [
    { id: 't-tenn', canonicalName: 'Tennessee' },
    { id: 't-conn', canonicalName: 'Connecticut' },
  ]
  const imageRows = [
    { teamId: 't-tenn', url: TENN, isPrimary: true, fetchedAt: day(13) },
    { teamId: 't-conn', url: CONN, isPrimary: true, fetchedAt: day(13) },
  ]

  beforeEach(() => {
    clearCollegeSchoolLogoCache()
    sportsTeamFindMany.mockReset().mockResolvedValue(sportsTeamRows)
    identityFindMany.mockReset().mockResolvedValue(identityRows)
    teamFindMany.mockReset().mockResolvedValue(teamRows)
    imageFindMany.mockReset().mockResolvedValue(imageRows)
  })

  it('reads the college sport, not the draft sport', async () => {
    await loadCollegeSchoolLogoResolver(' ncaab ')
    expect(sportsTeamFindMany.mock.calls[0][0].where).toEqual({ sport: 'NCAAB' })
    expect(identityFindMany.mock.calls[0][0].where).toMatchObject({ sportKey: 'NCAAB' })
    expect(teamFindMany.mock.calls[0][0].where).toEqual({ sportKey: 'NCAAB' })
    expect(imageFindMany.mock.calls[0][0].where).toMatchObject({ sportKey: 'NCAAB', imageType: 'logo' })
  })

  it('asks the stored team rows first and the identity names on a miss', async () => {
    const resolve = await loadCollegeSchoolLogoResolver('NCAAB')
    // Known to both: the crest a college league's own pool shows wins.
    expect(resolve('Tennessee Volunteers')).toBe('https://example.test/sportsteam-tenn.png')
    // Only the identity tables know ESPN's name for this school.
    expect(resolve('UConn Huskies')).toBe(CONN)
    expect(resolve('Alabama')).toBe('https://example.test/alabama.png')
    expect(resolve('Nowhere College Owls')).toBeNull()
  })

  it('reads once per ten minutes for a sport', async () => {
    const t0 = 1_800_000_000_000
    await loadCollegeSchoolLogoResolver('NCAAB', t0)
    await loadCollegeSchoolLogoResolver('NCAAB', t0 + 9 * 60 * 1000)
    expect(identityFindMany).toHaveBeenCalledTimes(1)
    await loadCollegeSchoolLogoResolver('NCAAF', t0 + 9 * 60 * 1000)
    expect(identityFindMany).toHaveBeenCalledTimes(2)
    await loadCollegeSchoolLogoResolver('NCAAB', t0 + 11 * 60 * 1000)
    expect(identityFindMany).toHaveBeenCalledTimes(3)
  })

  it('still answers from the stored team rows when the identity tables cannot be read, and tries again next time', async () => {
    identityFindMany.mockRejectedValueOnce(new Error('relation does not exist'))
    const t0 = 1_800_000_000_000
    const first = await loadCollegeSchoolLogoResolver('NCAAB', t0)
    expect(first('Tennessee Volunteers')).toBe('https://example.test/sportsteam-tenn.png')
    expect(first('UConn Huskies')).toBeNull()
    const second = await loadCollegeSchoolLogoResolver('NCAAB', t0 + 1000)
    expect(identityFindMany).toHaveBeenCalledTimes(2)
    expect(second('UConn Huskies')).toBe(CONN)
  })

  it('never throws, whatever the database does', async () => {
    sportsTeamFindMany.mockRejectedValue(new Error('down'))
    identityFindMany.mockRejectedValue(new Error('down'))
    teamFindMany.mockRejectedValue(new Error('down'))
    imageFindMany.mockRejectedValue(new Error('down'))
    const resolve = await loadCollegeSchoolLogoResolver('NCAAB')
    expect(resolve('Tennessee Volunteers')).toBeNull()
  })
})

describe('the draft pool asks for college crests', () => {
  const source = readFileSync(join(process.cwd(), 'lib/draft-room/getResolvedDraftPoolForLeague.ts'), 'utf8').replace(/\r\n/g, '\n')

  it("passes the league's college sport for the pool's prospects", () => {
    // Line-anchored, so a comment that describes the call cannot satisfy this.
    expect(source).toMatch(
      /^ {2}entries = applyStoredTeamLogos\(\n {4}entries,\n {4}await loadDraftPoolTeamLogoResolver\(sport\),\n {4}devyCollegeSport && entries\.some\(isCollegeDraftEntry\) \? await loadCollegeSchoolLogoResolver\(devyCollegeSport\) : null,\n {2}\)$/m,
    )
  })

  it('takes the college sport from the draft sport, as the prospect pool itself does', () => {
    expect(source).toMatch(/^ {2}const devyCollegeSport = devyPoolSportForDraftSport\(sport\)$/m)
  })
})

// @vitest-environment node
/**
 * Screen-aware source links — lineup, waivers, trade — behind a verified gate.
 *
 * The rule under test: an unverified format is never a destination. It falls
 * back to the league page and carries its URL as `candidate` for the
 * verification pass to click. The census at the bottom pins which formats are
 * verified today, so flipping a flag is a visible, deliberate test change.
 */
import { describe, expect, it } from 'vitest'
import { handoffFor, verifiedHandoff } from '@/lib/core-app/platformLinks'
import {
  isSafeProviderUrl,
  normalizeYahooLeagueId,
  normalizeYahooTeamId,
  PROVIDER_ALLOWED_HOSTS,
  resolveSourceLink,
  resolveSourceScreenLink,
  VERIFIED_SCREENS,
} from '@/lib/league-links/sourceLinkResolver'

describe('Yahoo id normalizers — three stored shapes, one URL number', () => {
  it('reads the league number out of a bare id, a full key, and a pasted URL', () => {
    expect(normalizeYahooLeagueId('1361311')).toBe('1361311')
    expect(normalizeYahooLeagueId('449.l.1361311')).toBe('1361311')
    expect(normalizeYahooLeagueId('https://football.fantasysports.yahoo.com/f1/1361311/3')).toBe('1361311')
    expect(normalizeYahooLeagueId('not-an-id')).toBeNull()
    expect(normalizeYahooLeagueId('')).toBeNull()
  })
  it('reads the team number out of a team key or a bare number', () => {
    expect(normalizeYahooTeamId('449.l.1361311.t.3')).toBe('3')
    expect(normalizeYahooTeamId('3')).toBe('3')
    expect(normalizeYahooTeamId('u-tasha')).toBeNull()
  })
})

describe('resolveSourceScreenLink', () => {
  const sleeper = { platform: 'sleeper', sourceLeagueId: '123456', leagueName: 'Dynasty Dragons', season: 2026 }
  const espn = { platform: 'espn', sourceLeagueId: '888', leagueName: 'Gridiron Gang', season: 2026, teamId: '2' }
  const yahoo = { platform: 'yahoo', sourceLeagueId: '449.l.1361311', leagueName: 'Waiver Warriors', season: 2026, teamId: '449.l.1361311.t.3' }

  it('Sleeper lineup and waivers are verified and land on the screen', () => {
    const lineup = resolveSourceScreenLink({ ...sleeper, screen: 'lineup' })
    expect(lineup).toMatchObject({ href: 'https://sleeper.com/leagues/123456/team', verified: true, screen: 'lineup', destinationType: 'action', candidate: null })
    const waivers = resolveSourceScreenLink({ ...sleeper, screen: 'waivers' })
    expect(waivers).toMatchObject({ href: 'https://sleeper.com/leagues/123456/players', verified: true, screen: 'waivers' })
  })

  /*
   * ⚠ THE GATE. Unverified means the league page, with the candidate carried,
   * never used. Sleeper's trade screen was the last unverified launch format
   * and it flipped on 2026-09-06 (Guap opened it on league 1313566817444167680
   * and landed on the trade screen), so no live format exercises the gate
   * today — the no-format branch below is the nearest live neighbour. Adding
   * a provider screen with `verified: false` must come with a test here.
   */
  it('Sleeper trade is verified and lands on the trade screen', () => {
    const trade = resolveSourceScreenLink({ ...sleeper, screen: 'trade' })
    expect(trade).toMatchObject({ href: 'https://sleeper.com/leagues/123456/trades', verified: true, screen: 'trade', destinationType: 'action', candidate: null })
  })

  it('a provider with no screen formats falls back to its approved page, unverified, with nothing to carry', () => {
    const trade = resolveSourceScreenLink({ platform: 'mfl', sourceLeagueId: '123', leagueName: 'Old Guard', season: 2026, screen: 'trade' })
    expect(trade).toMatchObject({ verified: false, screen: 'trade', candidate: null })
    expect(trade.href).toMatch(/^https:\/\/www\.myfantasyleague\.com/)
  })

  /*
   * Verified 2026-09-05 on Guap's own leagues, each opened signed in and the
   * settled URL pasted back: ESPN league 919055222 team 7 season 2026, Yahoo
   * league 1361311 team 10. The expected hrefs below ARE those settled URLs.
   */
  it('ESPN lineup and waivers are verified and land on the team page and the free-agent list', () => {
    const real = { platform: 'espn', sourceLeagueId: '919055222', season: 2026, teamId: '7' }
    expect(resolveSourceScreenLink({ ...real, screen: 'lineup' })).toMatchObject({
      href: 'https://fantasy.espn.com/football/team?leagueId=919055222&teamId=7&seasonId=2026',
      verified: true,
      screen: 'lineup',
      destinationType: 'action',
      candidate: null,
    })
    expect(resolveSourceScreenLink({ ...real, screen: 'waivers' })).toMatchObject({
      href: 'https://fantasy.espn.com/football/players/add?leagueId=919055222&seasonId=2026',
      verified: true,
      screen: 'waivers',
    })
  })

  /*
   * ESPN has no standalone trade URL: `/football/trade?…` returned "Page not
   * found" on league 919055222. A trade is proposed from the other manager's
   * team page, so the trade link is the verified team-page format with the
   * PARTNER's id — and with no partner known, the league page.
   */
  it('ESPN trade lands on the partner’s team page, and on the league page without a partner', () => {
    const real = { platform: 'espn', sourceLeagueId: '919055222', season: 2026, teamId: '7' }
    expect(resolveSourceScreenLink({ ...real, screen: 'trade', partnerTeamId: '3' })).toMatchObject({
      href: 'https://fantasy.espn.com/football/team?leagueId=919055222&teamId=3&seasonId=2026',
      verified: true,
      screen: 'trade',
    })
    expect(resolveSourceScreenLink({ ...real, screen: 'trade' })).toMatchObject({
      href: 'https://fantasy.espn.com/football/league?leagueId=919055222&seasonId=2026',
      verified: false,
      candidate: null,
    })
  })

  it('Yahoo lineup, waivers and trade are verified, from any stored id shape', () => {
    const fromUrl = { platform: 'yahoo', sourceLeagueId: 'https://football.fantasysports.yahoo.com/f1/1361311/10', teamId: '10' }
    expect(resolveSourceScreenLink({ ...fromUrl, screen: 'lineup' })).toMatchObject({ href: 'https://football.fantasysports.yahoo.com/f1/1361311/10', verified: true })
    expect(resolveSourceScreenLink({ ...fromUrl, screen: 'waivers' })).toMatchObject({ href: 'https://football.fantasysports.yahoo.com/f1/1361311/players', verified: true })
    // Verified without a counterparty parameter; none is appended even when a partner is known.
    expect(resolveSourceScreenLink({ ...fromUrl, screen: 'trade', partnerTeamId: '449.l.1361311.t.7' })).toMatchObject({
      href: 'https://football.fantasysports.yahoo.com/f1/1361311/10/proposetrade',
      verified: true,
      screen: 'trade',
    })
    const fromKey = { platform: 'yahoo', sourceLeagueId: '449.l.1361311', teamId: '449.l.1361311.t.10' }
    expect(resolveSourceScreenLink({ ...fromKey, screen: 'trade' })?.href).toBe('https://football.fantasysports.yahoo.com/f1/1361311/10/proposetrade')
  })

  it('a format that needs a team id builds no candidate without one', () => {
    const noTeam = resolveSourceScreenLink({ ...espn, teamId: null, screen: 'lineup' })
    expect(noTeam).toMatchObject({ verified: false, candidate: null, destinationType: 'league' })
    const badTeam = resolveSourceScreenLink({ ...espn, teamId: 'u-me', screen: 'trade' })
    expect(badTeam?.candidate).toBeNull()
  })

  it('the league screen is the plain league page, and a native league resolves to nothing', () => {
    expect(resolveSourceScreenLink({ ...espn, screen: 'league' })).toMatchObject({ screen: 'league', verified: true, candidate: null })
    expect(resolveSourceScreenLink({ platform: 'manual', sourceLeagueId: 'x', screen: 'lineup' })).toBeNull()
  })

  it('every href AND every candidate passes the provider allowlist', () => {
    for (const ctx of [sleeper, espn, yahoo]) {
      for (const screen of ['league', 'lineup', 'waivers', 'trade'] as const) {
        const link = resolveSourceScreenLink({ ...ctx, screen, partnerTeamId: '5' })
        expect(link).not.toBeNull()
        const hosts = PROVIDER_ALLOWED_HOSTS[link!.provider]
        expect(isSafeProviderUrl(link!.href, hosts)).toBe(true)
        if (link!.candidate) expect(isSafeProviderUrl(link!.candidate, hosts)).toBe(true)
      }
    }
  })
})

/*
 * 🛑 THE CENSUS. A format becomes verified only with the league and team id it
 * was opened on, recorded in the commit that flips it. If this assertion
 * fails, someone flipped a flag — make sure that record exists.
 */
describe('VERIFIED_SCREENS census', () => {
  it('pins which formats are live destinations today', () => {
    expect(VERIFIED_SCREENS).toEqual({
      // Sleeper trade verified 2026-09-06 by Guap on league 1313566817444167680 (roster 1).
      sleeper: ['league', 'lineup', 'waivers', 'trade'],
      // Verified 2026-09-05 by Guap on league 919055222 / team 7 (ESPN) and 1361311 / team 10 (Yahoo).
      // ESPN "trade" is the partner's team page — /football/trade 404s.
      espn: ['league', 'lineup', 'waivers', 'trade'],
      yahoo: ['league', 'lineup', 'waivers', 'trade'],
      mfl: [],
      // League page only — fantrax.com/fantasy/league/<id>/home, the address-bar URL users copy their
      // id from (league v2kzedypmm8jp61b, lib/league-import/fantrax/fantraxApi.ts parseFantraxLeagueId).
      // Lineup (/team/roster) is a candidate only, awaiting a signed-in check — see sourceLinkResolver.
      fantrax: ['league'],
      fleaflicker: [],
    })
  })
})

describe('Fantrax — needs Fantrax\'s own league id, never the local uuid', () => {
  const REAL = 'v2kzedypmm8jp61b'
  // What `League.platformLeagueId` actually holds for a Fantrax league: the local FantraxLeague.id.
  const LOCAL_UUID = '3f2b8c1e-9a4d-4e6b-8c2a-1d5e7f9a0b3c'

  it('builds the league page from Fantrax\'s id, preserving its case', () => {
    const link = resolveSourceScreenLink({ platform: 'fantrax', sourceLeagueId: 'V2kZedYpmm8Jp61B', leagueName: 'X', screen: 'league' })!
    // Parsed rather than spelled out: the DB-first guard reads a literal provider URL as a feed call.
    expect(new URL(link.href).hostname).toBe('www.fantrax.com')
    expect(new URL(link.href).pathname).toBe('/fantasy/league/V2kZedYpmm8Jp61B/home')
    expect(link.verified).toBe(true)
  })

  it('refuses the local uuid: homepage, not a link to a league that does not exist', () => {
    for (const screen of ['league', 'lineup'] as const) {
      const link = resolveSourceScreenLink({ platform: 'fantrax', sourceLeagueId: LOCAL_UUID, leagueName: 'X', screen })!
      expect(link.href).not.toContain('/fantasy/league/')
      expect(link.destinationType).toBe('homepage')
      expect(link.verified).toBe(false)
      expect(link.candidate).toBeNull()
    }
  })

  it('lineup is a candidate only — the league page is the destination until it is verified', () => {
    const link = resolveSourceScreenLink({ platform: 'fantrax', sourceLeagueId: REAL, leagueName: 'X', screen: 'lineup' })!
    expect(link.verified).toBe(false)
    expect(new URL(link.href).pathname).toBe(`/fantasy/league/${REAL}/home`)
    expect(new URL(link.candidate!).hostname).toBe('www.fantrax.com')
    expect(new URL(link.candidate!).pathname).toBe(`/fantasy/league/${REAL}/team/roster`)
  })

  it('rejects ids that could smuggle a path or a host', () => {
    for (const id of ['abc/../../evil', 'abcdefgh?x=1', 'abcdefgh#frag', 'evil.com/abcdefgh', 'short']) {
      const link = resolveSourceScreenLink({ platform: 'fantrax', sourceLeagueId: id, leagueName: 'X', screen: 'league' })!
      expect(link.href).not.toContain('/fantasy/league/')
      expect(link.destinationType).toBe('homepage')
    }
  })
})

describe('Yahoo runs each sport on its own site', () => {
  const league = { platform: 'yahoo', sourceLeagueId: '466.l.424242', teamId: '466.l.424242.t.3', leagueName: 'Hoops' }

  it.each([
    ['NBA', 'https://basketball.fantasysports.yahoo.com/nba/424242'],
    ['mlb', 'https://baseball.fantasysports.yahoo.com/b1/424242'],
    ['NHL', 'https://hockey.fantasysports.yahoo.com/hockey/424242'],
    ['NFL', 'https://football.fantasysports.yahoo.com/f1/424242'],
    [null, 'https://football.fantasysports.yahoo.com/f1/424242'],
  ])('%s opens %s', (sport, href) => {
    expect(resolveSourceLink({ ...league, sport })).toMatchObject({ href, destinationType: 'league' })
  })

  it('sends other sports to the league page, because their screens were never opened', () => {
    for (const screen of ['lineup', 'waivers', 'trade'] as const) {
      expect(resolveSourceScreenLink({ ...league, sport: 'NBA', screen })).toMatchObject({
        verified: false,
        href: 'https://basketball.fantasysports.yahoo.com/nba/424242',
        candidate: expect.stringContaining('basketball.fantasysports.yahoo.com/nba/424242/'),
      })
      expect(resolveSourceScreenLink({ ...league, sport: 'NFL', screen })?.verified).toBe(true)
    }
  })

  it('falls back to that sport’s front page', () => {
    expect(resolveSourceLink({ platform: 'yahoo', sport: 'NHL' })).toMatchObject({ href: 'https://hockey.fantasysports.yahoo.com', isFallback: true })
  })

  it('offers no “your lineup” button we have not verified, only the league itself', () => {
    const l = { id: 'L', name: 'Hoops', platform: 'yahoo', sport: 'NBA', platformLeagueId: '466.l.424242', teamId: '3' }
    expect(verifiedHandoff(l, 'lineup')).toBeNull()
    expect(handoffFor(l, 'lineup')).toMatchObject({ href: 'https://basketball.fantasysports.yahoo.com/nba/424242', screen: 'League' })
  })
})

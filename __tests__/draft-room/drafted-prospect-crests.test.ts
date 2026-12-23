/**
 * A DRAFTED college prospect's school crest.
 *
 * The player pool gives an undrafted prospect his school's stored crest. Once drafted he is drawn
 * from the pick — board tile, "picked" banner, chat card, roster lists — and the pick carried no
 * crest, so each of those showed three letters cut from the school's name ("TEN", "UCO", "ST.").
 * The server now puts the stored crest on the pick, for college picks only: a pro pick must never
 * be looked up under the college sport, where a club's abbreviation can equal a school's short name.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const loadCollege = vi.fn()
vi.mock('@/lib/draft-room/draftPoolTeamLogos', () => ({
  loadCollegeSchoolLogoResolver: (...args: unknown[]) => loadCollege(...args),
}))

import {
  collegeRoundsOfSession,
  isCollegeDraftPick,
  loadSchoolCrestForPicks,
  type SchoolCrestPick,
} from '@/lib/draft-room/draftPickSchoolCrests'
import { resolvePickAnnouncementAssets } from '@/lib/draft-room/resolvePickAnnouncementAssets'
import type { DraftPickSnapshot } from '@/lib/live-draft-engine/types'

const TENN = 'https://r2.thesportsdb.com/images/media/team/badge/tennessee.png'
const MIAMI_FL = 'https://r2.thesportsdb.com/images/media/team/badge/miami-hurricanes.png'

const NO_ROUNDS = { all: false, rounds: new Set<number>() }
const pick = (over: Partial<SchoolCrestPick> = {}): SchoolCrestPick => ({
  round: 1, team: 'Tennessee Volunteers', playerId: 'p1', assetType: 'player', source: 'user', ...over,
})

/** What the college sport's stored crests answer. "MIA" is the trap: a school's short name. */
const collegeCrests = vi.fn((team: string | null | undefined) =>
  team === 'Tennessee Volunteers' ? TENN : team === 'MIA' ? MIAMI_FL : null,
)

beforeEach(() => {
  loadCollege.mockReset()
  loadCollege.mockResolvedValue(collegeCrests)
  collegeCrests.mockClear()
})

describe('isCollegeDraftPick', () => {
  it('knows a college pick by how it was stored', () => {
    expect(isCollegeDraftPick(pick({ assetType: 'devy_pick' }))).toBe(true)
    expect(isCollegeDraftPick(pick({ assetType: 'c2c_college' }))).toBe(true)
  })

  it('knows a college basketball player by his id, whatever the asset type says', () => {
    expect(isCollegeDraftPick(pick({ playerId: 'espn:ncaab:4433137', assetType: 'player' }))).toBe(true)
  })

  it('is false for a pro pick with no college marker', () => {
    expect(isCollegeDraftPick(pick({ team: 'MIA' }))).toBe(false)
    expect(isCollegeDraftPick(pick({ team: 'MIA', assetType: null, source: null, playerId: null }))).toBe(false)
  })

  it('is false for a promoted prospect, who is on a pro club by then', () => {
    expect(isCollegeDraftPick(pick({ assetType: 'devy_pick', source: 'promoted_devy', team: 'MIA' }))).toBe(false)
    expect(isCollegeDraftPick(pick({ source: 'promoted_devy' }), { all: true, rounds: new Set() })).toBe(false)
  })

  it('counts a player picked in a college-only round — the clock auto-pick in a football devy league', () => {
    const rounds = { all: false, rounds: new Set([3, 4]) }
    expect(isCollegeDraftPick(pick({ round: 3, source: 'auto' }), rounds)).toBe(true)
    expect(isCollegeDraftPick(pick({ round: 2, source: 'auto' }), rounds)).toBe(false)
  })

  it('counts every player pick of a draft that is a college draft', () => {
    expect(isCollegeDraftPick(pick({ round: 9, source: 'auto' }), { all: true, rounds: new Set() })).toBe(true)
  })

  it('does not count a traded slot or a dispersal asset that sits in a college round', () => {
    const rounds = { all: true, rounds: new Set([1]) }
    expect(isCollegeDraftPick(pick({ assetType: 'pick_slot' }), rounds)).toBe(false)
    expect(isCollegeDraftPick(pick({ assetType: 'dispersal_asset' }), rounds)).toBe(false)
    expect(isCollegeDraftPick(pick({ assetType: 'rookie_pick' }), rounds)).toBe(false)
  })
})

describe('collegeRoundsOfSession', () => {
  it('reads the devy rounds and the C2C college rounds that are switched on', () => {
    const got = collegeRoundsOfSession({
      draftModeLabel: 'startup',
      devyConfig: { enabled: true, devyRounds: [5, 6] },
      c2cConfig: { enabled: true, collegeRounds: [9] },
    })
    expect(got.all).toBe(false)
    expect([...got.rounds].sort()).toEqual([5, 6, 9])
  })

  it('ignores settings that are switched off, missing or malformed', () => {
    expect(collegeRoundsOfSession({ devyConfig: { enabled: false, devyRounds: [1, 2] } }).rounds.size).toBe(0)
    expect(collegeRoundsOfSession({ devyConfig: null, c2cConfig: 'nope' }).rounds.size).toBe(0)
    expect([...collegeRoundsOfSession({ devyConfig: { enabled: true, devyRounds: [1, 'x', null, 2] } }).rounds]).toEqual([1, 2])
  })

  it('treats a draft labelled college as college in every round', () => {
    expect(collegeRoundsOfSession({ draftModeLabel: 'college' }).all).toBe(true)
    expect(collegeRoundsOfSession({ draftModeLabel: 'startup_college' }).all).toBe(true)
    expect(collegeRoundsOfSession({ draftModeLabel: 'startup_pro' }).all).toBe(false)
    expect(collegeRoundsOfSession({ draftModeLabel: null }).all).toBe(false)
  })
})

describe('loadSchoolCrestForPicks', () => {
  it("gives a drafted prospect his school's crest and a pro in the same draft none", async () => {
    const prospect = pick({ assetType: 'devy_pick' })
    const pro = pick({ team: 'MIA', playerId: 'nba-1' })
    const crest = await loadSchoolCrestForPicks({ sport: 'NBA', picks: [pro, prospect], collegeRounds: NO_ROUNDS })
    expect(loadCollege).toHaveBeenCalledTimes(1)
    expect(loadCollege).toHaveBeenCalledWith('NCAAB')
    expect(crest(prospect)).toBe(TENN)
    expect(crest(pro)).toBeNull()
  })

  it('never asks the college sport about a pro — whose abbreviation a school may share', async () => {
    const pro = pick({ team: 'MIA', playerId: 'nba-1' })
    const crest = await loadSchoolCrestForPicks({ sport: 'NBA', picks: [pro, pick({ assetType: 'devy_pick' })], collegeRounds: NO_ROUNDS })
    expect(crest(pro)).toBeNull()
    expect(collegeCrests.mock.calls.map((c) => c[0])).not.toContain('MIA')
  })

  it('reads college football for an NFL draft', async () => {
    await loadSchoolCrestForPicks({ sport: 'nfl', picks: [pick({ assetType: 'devy_pick' })], collegeRounds: NO_ROUNDS })
    expect(loadCollege).toHaveBeenCalledWith('NCAAF')
  })

  it('reads nothing when the draft holds no college pick', async () => {
    const crest = await loadSchoolCrestForPicks({ sport: 'NBA', picks: [pick({ team: 'MIA' }), pick({ team: 'BOS' })], collegeRounds: NO_ROUNDS })
    expect(loadCollege).not.toHaveBeenCalled()
    expect(crest(pick({ team: 'MIA' }))).toBeNull()
  })

  it('reads nothing for a sport with no college layer', async () => {
    for (const sport of ['MLB', 'NHL', 'SOCCER', '', null, undefined]) {
      const crest = await loadSchoolCrestForPicks({ sport, picks: [pick({ assetType: 'devy_pick' })], collegeRounds: NO_ROUNDS })
      expect(crest(pick({ assetType: 'devy_pick' }))).toBeNull()
    }
    expect(loadCollege).not.toHaveBeenCalled()
  })

  it('uses the college-only rounds for a pick stored as a plain player', async () => {
    const auto = pick({ round: 4, source: 'auto' })
    const crest = await loadSchoolCrestForPicks({ sport: 'NFL', picks: [auto], collegeRounds: { all: false, rounds: new Set([4]) } })
    expect(crest(auto)).toBe(TENN)
    expect(crest(pick({ round: 1, source: 'auto', team: 'MIA' }))).toBeNull()
  })

  it('answers null for a school with no stored crest', async () => {
    const unknown = pick({ assetType: 'devy_pick', team: 'Lindenwood Lions' })
    const crest = await loadSchoolCrestForPicks({ sport: 'NBA', picks: [unknown], collegeRounds: NO_ROUNDS })
    expect(crest(unknown)).toBeNull()
  })

  it('never throws: a draft room opens without crests when the lookup fails', async () => {
    loadCollege.mockRejectedValue(new Error('db down'))
    const prospect = pick({ assetType: 'devy_pick' })
    const crest = await loadSchoolCrestForPicks({ sport: 'NBA', picks: [prospect], collegeRounds: NO_ROUNDS })
    expect(crest(prospect)).toBeNull()
  })
})

describe('the "picked" banner', () => {
  const drafted = (over: Partial<DraftPickSnapshot> = {}): DraftPickSnapshot => ({
    id: 'pk1', overall: 1, round: 1, slot: 1, rosterId: 'r1', displayName: 'Team 1',
    playerName: 'Jalen Haralson', position: 'G', team: 'Tennessee Volunteers', byeWeek: null, playerId: 'espn:ncaab:1',
    tradedPickMeta: null, source: 'user', pickLabel: '1.01', createdAt: new Date(0).toISOString(), ...over,
  })
  const poolRow = (logo: string | null) =>
    [{ id: 'espn:ncaab:1', name: 'Jalen Haralson', position: 'G', team: 'Tennessee Volunteers', display: { playerId: 'espn:ncaab:1', assets: { teamLogoUrl: logo } } }] as never

  it("shows the crest the server put on the pick, ahead of the pool's", () => {
    const got = resolvePickAnnouncementAssets(drafted({ teamLogoUrl: TENN }), poolRow('https://a.espncdn.com/i/teamlogos/nba/500/tennessee volunteers.png'))
    expect(got.teamLogoUrl).toBe(TENN)
  })

  it('shows the pick crest when the drafted player is no longer in the pool', () => {
    expect(resolvePickAnnouncementAssets(drafted({ teamLogoUrl: TENN }), [] as never).teamLogoUrl).toBe(TENN)
  })

  it("keeps the pool's logo for a pick that carries none — every pro", () => {
    const club = 'https://a.espncdn.com/i/teamlogos/nba/500/okc.png'
    expect(resolvePickAnnouncementAssets(drafted(), poolRow(club)).teamLogoUrl).toBe(club)
    expect(resolvePickAnnouncementAssets(drafted({ teamLogoUrl: '  ' }), poolRow(club)).teamLogoUrl).toBe(club)
  })
})

describe('every surface that draws a drafted player reads the pick crest', () => {
  const src = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n')
  const count = (text: string, re: RegExp) => (text.match(re) ?? []).length

  it('the room snapshot puts it on the pick', () => {
    const text = src('lib/live-draft-engine/DraftSessionService.ts')
    expect(count(text, /^\s*\.\.\.\(schoolCrest\(p\) \? \{ teamLogoUrl: schoolCrest\(p\) \} : \{\}\),$/gm)).toBe(1)
    expect(count(text, /^\s*const schoolCrest = await loadSchoolCrestForPicks\(\{$/gm)).toBe(1)
    expect(count(text, /^\s*collegeRounds: collegeRoundsOfSession\(session\),$/gm)).toBe(1)
  })

  it('the chat card gets it when the pick is made', () => {
    const text = src('lib/live-draft-engine/PickSubmissionService.ts')
    expect(count(text, /^\s*teamLogoUrl: await chatSchoolCrest\(\)\.catch\(\(\) => null\),$/gm)).toBe(1)
  })

  it('my-picks list, the roster panel and the tile card', () => {
    const page = src('components/app/draft-room/DraftRoomPageClient.tsx')
    // Exactly two: the my-picks list and the roster panel's picks. NOT the roster strip: its
    // avatars are 24px with no badge, and a crest there covered the second initial.
    expect(count(page, /^\s*teamLogoUrl: p\.teamLogoUrl \?\? null,$/gm)).toBe(2)
    expect(count(page, /^\s*teamLogoUrl: boardCardPick\.teamLogoUrl \?\? boardCardPool\?\.display\?\.assets\?\.teamLogoUrl \?\? null,$/gm)).toBe(1)
    expect(count(src('components/app/draft-room/DraftTeamPanel.tsx'), /teamLogoUrl: p\.teamLogoUrl/g)).toBe(0)
  })

  it('the board copies the crest into its tile, and the roster panel draws it', () => {
    // Rendered for real in drafted-prospect-crest-surfaces.test.tsx; this pins the two copy sites.
    const boardSrc = src('components/app/draft-room/DraftBoard.tsx')
    expect(count(boardSrc, /^\s*teamLogoUrl: pick\.teamLogoUrl \?\? null,$/gm)).toBe(1)
    expect(count(boardSrc, /^\s*teamLogoUrl: existing\?\.teamLogoUrl \?\? null,$/gm)).toBe(1)
    expect(count(src('components/app/draft-room/ResultsRosterPanel.tsx'), /^\s*teamLogoUrl=\{entry\.pick\.teamLogoUrl \?\? null\}$/gm)).toBe(1)
  })

  it('the finished-draft lists', () => {
    const text = src('components/app/draft-room/PostDraftView.tsx')
    expect(count(text, /teamLogoUrl=\{crestByOverall\??\.get\(p\.overall\)\}/g)).toBe(3)
    expect(count(text, /^\s*crestByOverall=\{crestByOverall\}$/gm)).toBe(1)
  })
})

import { describe, expect, it } from 'vitest'

import {
  matchTeam,
  parseDevyRightsCsv,
  planDevyRightsImport,
  type DevyCandidate,
  type ImportTeam,
} from '@/lib/devy/importedDevyRights'

/*
 * Support ticket gqog8u (2026-12-01): a manager in a Sleeper-imported devy league asked whether
 * uploading his league's devy sheet would work. These pin what the import does with that sheet.
 */

const cand = (id: string, name: string, position: string, school: string, over: Partial<DevyCandidate> = {}): DevyCandidate => ({
  id,
  name,
  normalizedName: name.toLowerCase().replace(/[^a-z ]/g, ''),
  position,
  school,
  graduatedToNFL: false,
  ...over,
})

const CANDIDATES = [
  cand('arch', 'Arch Manning', 'QB', 'Texas'),
  cand('jsmith-osu', 'Jeremiah Smith', 'WR', 'Ohio State'),
  cand('jwill-a', 'Josh Williams', 'RB', 'Alabama'),
  cand('jwill-b', 'Josh Williams', 'LB', 'Oregon'),
  cand('pro', 'Travis Hunter', 'WR', 'Colorado', { graduatedToNFL: true }),
  cand('jr', 'Marvin Jones Jr.', 'DE', 'Oklahoma'),
]
const TEAMS: ImportTeam[] = [
  { rosterId: 'r-rob', ownerName: 'BostonTeaParty', teamName: 'Tea Party' },
  { rosterId: 'r-farm', ownerName: 'farmboss', teamName: 'Down on the Farm FC' },
]
const plan = (csv: string, over: Partial<Parameters<typeof planDevyRightsImport>[0]> = {}) =>
  planDevyRightsImport({
    rows: parseDevyRightsCsv(csv).rows,
    candidates: CANDIDATES,
    teams: TEAMS,
    heldBy: new Map(),
    isCommissioner: true,
    viewerRosterIds: ['r-farm'],
    ...over,
  })

describe('parsing the league sheet', () => {
  it('reads a comma sheet with a header, in any column order', () => {
    const { rows, errors } = parseDevyRightsCsv('Owner,School,Player,Pos\nBostonTeaParty,Texas,Arch Manning,QB\n\n')
    expect(errors).toEqual([])
    expect(rows).toEqual([{ line: 2, player: 'Arch Manning', position: 'QB', school: 'Texas', owner: 'BostonTeaParty' }])
  })

  it('reads a range pasted out of Google Sheets (tabs) and quoted cells with commas', () => {
    const tabs = parseDevyRightsCsv('Player\tPosition\tCollege\tManager\nArch Manning\tQB\tTexas\tfarmboss')
    expect(tabs.rows[0]).toMatchObject({ player: 'Arch Manning', school: 'Texas', owner: 'farmboss' })
    const quoted = parseDevyRightsCsv('Player,School,Owner\n"Jones Jr., Marvin",Oklahoma,"Tea Party"')
    expect(quoted.rows[0]).toMatchObject({ player: 'Jones Jr., Marvin', school: 'Oklahoma', owner: 'Tea Party' })
  })

  it('reads "Team" as the owner only when no Owner column exists', () => {
    expect(parseDevyRightsCsv('Player,Team\nArch Manning,Tea Party').rows[0]!.owner).toBe('Tea Party')
    expect(parseDevyRightsCsv('Player,Team,Owner\nArch Manning,Texas,farmboss').rows[0]!.owner).toBe('farmboss')
  })

  it('says what is wrong with a sheet it cannot read', () => {
    expect(parseDevyRightsCsv('').errors[0]).toMatch(/empty/)
    expect(parseDevyRightsCsv('Arch Manning,QB,Texas').errors[0]).toMatch(/Player/)
  })
})

describe('matching rows to prospects and teams', () => {
  it('a clear row is ready, on the right team', () => {
    const p = plan('Player,Position,School,Owner\nArch Manning,QB,Texas,@BostonTeaParty\nJeremiah Smith,WR,Ohio St,Down on the Farm FC')
    expect(p.rows.map((r) => [r.status, r.devyPlayerId, r.rosterId])).toEqual([
      ['ready', 'arch', 'r-rob'],
      ['ready', 'jsmith-osu', 'r-farm'],
    ])
    expect(p.counts.ready).toBe(2)
  })

  it('never guesses between two players with one name — school or position settles it', () => {
    const ambiguous = plan('Player,Owner\nJosh Williams,farmboss').rows[0]!
    expect(ambiguous.status).toBe('player_ambiguous')
    expect(ambiguous.options).toHaveLength(2)
    expect(plan('Player,School,Owner\nJosh Williams,Oregon,farmboss').rows[0]).toMatchObject({ status: 'ready', devyPlayerId: 'jwill-b' })
    expect(plan('Player,Pos,Owner\nJosh Williams,RB,farmboss').rows[0]).toMatchObject({ status: 'ready', devyPlayerId: 'jwill-a' })
  })

  it('a unique name is kept even when the sheet spells the school differently (a transfer, an abbreviation)', () => {
    expect(plan('Player,School,Owner\nArch Manning,UT Austin,farmboss').rows[0]).toMatchObject({ status: 'ready', devyPlayerId: 'arch' })
  })

  it('matches a suffix either way', () => {
    expect(plan('Player,Owner\nMarvin Jones,farmboss').rows[0]).toMatchObject({ status: 'ready', devyPlayerId: 'jr' })
  })

  it('reports an unknown player, a player already in the NFL, and an owner it cannot place', () => {
    const p = plan('Player,Owner\nNobody Real,farmboss\nTravis Hunter,farmboss\nArch Manning,someone-else\nArch Manning,')
    expect(p.rows.map((r) => r.status)).toEqual(['player_not_found', 'already_in_nfl', 'owner_not_found', 'owner_missing'])
  })

  it('an owner matching two teams is refused, not picked', () => {
    expect(matchTeam('dup', [...TEAMS, { rosterId: 'x', ownerName: 'dup', teamName: null }, { rosterId: 'y', ownerName: null, teamName: 'Dup' }])).toBe('many')
  })
})

describe('who holds him, and who may load him', () => {
  it('does not move a prospect another team already holds, and skips one you already have', () => {
    const held = new Map([['arch', 'r-rob'], ['jsmith-osu', 'r-farm']])
    const p = plan('Player,Owner\nArch Manning,farmboss\nJeremiah Smith,farmboss', { heldBy: held })
    expect(p.rows.map((r) => r.status)).toEqual(['held_by_other_team', 'already_yours'])
    expect(p.rows[0]!.message).toContain('Tea Party')
  })

  it('counts a player once when the sheet lists him twice', () => {
    expect(plan('Player,Owner\nArch Manning,farmboss\nArch Manning,BostonTeaParty').rows.map((r) => r.status)).toEqual(['ready', 'duplicate_in_sheet'])
  })

  it('a manager who is not the commissioner loads only their own team — a blank owner means theirs', () => {
    const p = plan('Player,Owner\nArch Manning,\nJeremiah Smith,BostonTeaParty', { isCommissioner: false, viewerRosterIds: ['r-farm'] })
    expect(p.rows.map((r) => [r.status, r.rosterId])).toEqual([
      ['ready', 'r-farm'],
      ['not_your_team', 'r-rob'],
    ])
  })

  it('a commissioner must name the owner on every row', () => {
    expect(plan('Player\nArch Manning', { isCommissioner: true }).rows[0]!.status).toBe('owner_missing')
  })
})

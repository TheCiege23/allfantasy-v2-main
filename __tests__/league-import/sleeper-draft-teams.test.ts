import { describe, expect, it } from 'vitest'
import { DRAFT_TEAMS_RULE, draftMayBeReseated, holdersOfDraftedPlayers, restoreDraftTeams, settledDraftSlots, storedDraftNeedsTeams } from '@/lib/league-import/sleeper/draftTeams'

/**
 * Six teams, five rounds. Teams 4, 5 and 6 were drafted by people who are gone, and Sleeper has dealt their slots round:
 * it credits slot 4 to team 5, slot 5 to team 6 and slot 6 to team 4. Player `s4r2` is slot 4's pick in round 2.
 */
const ROUNDS = [1, 2, 3, 4, 5]
const order = { a: 1, b: 2, c: 3, gone4: 4, gone5: 5, gone6: 6 }
const rosters = [1, 2, 3, 4, 5, 6].map((id) => ({ roster_id: id, owner_id: ['a', 'b', 'c'][id - 1] ?? null }))
const DEALT: Record<number, number> = { 1: 1, 2: 2, 3: 3, 4: 5, 5: 6, 6: 4 }
const picks = ROUNDS.flatMap((round) => [1, 2, 3, 4, 5, 6].map((slot) => ({ round, draft_slot: slot, player_id: `s${slot}r${round}`, roster_id: DEALT[slot] as number | null })))
/** Week 1 with every team holding exactly what its own slot drafted. */
const week1 = [1, 2, 3, 4, 5, 6].map((id) => ({ roster_id: id, players: ROUNDS.map((round) => `s${id}r${round}`) }))

const restore = (over: Partial<Parameters<typeof restoreDraftTeams>[0]> = {}) =>
  restoreDraftTeams({ draftOrder: order, rosters, picks, tradedPicks: [], heldBy: holdersOfDraftedPlayers(week1, rosters), ...over }) as Array<(typeof picks)[number] & { provider_roster_id?: number | null }>
const teamsOfSlot = (rows: Array<{ draft_slot: number; roster_id: unknown }>, slot: number) => [...new Set(rows.filter((p) => p.draft_slot === slot).map((p) => p.roster_id))]

describe('which slots are still on their own team', () => {
  it('is the ones whose drafter still runs that team, as owner or co-owner', () => {
    expect([...settledDraftSlots(order, rosters)]).toEqual([[1, '1'], [2, '2'], [3, '3']])
    expect(settledDraftSlots(order, rosters.map((r) => (r.roster_id === 4 ? { ...r, co_owners: ['gone4'] } : r))).get(4)).toBe('4')
  })

  it('⚠ is not a team two drafters now share, nor a person who now runs two teams', () => {
    expect(settledDraftSlots(order, rosters.map((r) => (r.roster_id === 1 ? { ...r, co_owners: ['gone4'] } : r))).has(1)).toBe(false)
    expect(settledDraftSlots(order, rosters.map((r) => (r.roster_id === 4 ? { ...r, owner_id: 'a' } : r))).has(1)).toBe(false)
  })

  it('takes two teams without their drafter for Sleeper to have mixed any up', () => {
    expect(draftMayBeReseated(order, rosters)).toBe(true)
    expect(draftMayBeReseated(order, rosters.map((r) => (r.roster_id > 4 ? { ...r, owner_id: `gone${r.roster_id}` } : r)))).toBe(false)
    expect(draftMayBeReseated(null, rosters)).toBe(false)
  })
})

describe('restoreDraftTeams', () => {
  it('puts every dealt-out slot back on the team that held its players in week 1, and touches no other pick', () => {
    const out = restore()
    for (const slot of [1, 2, 3, 4, 5, 6]) expect(teamsOfSlot(out, slot), `slot ${slot}`).toEqual([slot > 3 ? String(slot) : slot])
    expect(out.find((p) => p.player_id === 's4r1')).toMatchObject({ roster_id: '4', provider_roster_id: 5 })
    expect(out[0]).toBe(picks[0])
  })

  it('does the same for a team someone else has taken over', () => {
    expect(teamsOfSlot(restore({ rosters: rosters.map((r) => (r.roster_id === 4 ? { ...r, owner_id: 'newcomer' } : r)) }), 4)).toEqual(['4'])
  })

  it('follows the picks the draft itself traded', () => {
    // Team 4 sent its round 2 pick to team 5, so team 5 held that player in week 1 and made that pick.
    const heldBy = new Map(holdersOfDraftedPlayers(week1, rosters)).set('s4r2', '5')
    const out = restore({ heldBy, tradedPicks: [{ roster_id: 4, round: 2, owner_id: 5 }] })
    expect(out.filter((p) => p.draft_slot === 4).map((p) => String(p.roster_id))).toEqual(['4', '5', '4', '4', '4'])
  })

  it('survives players dropped or moved before week 1', () => {
    const heldBy = new Map(holdersOfDraftedPlayers(week1, rosters)).set('s4r1', '1').set('s4r5', '6')
    heldBy.delete('s4r3')
    expect(teamsOfSlot(restore({ heldBy }), 4)).toEqual(['4'])
  })

  /*
   * The commissioner drafted slot 3 for team 3 and now runs team 5, whose own drafter is gone. Sleeper moved slot 3 with
   * him. Real: a best ball Guilly league's 2024 draft put his 15 picks on team 2 and left team 2's 15 with no team.
   */
  const moved = rosters.map((r) => ({ ...r, owner_id: ({ 1: 'a', 2: 'b', 5: 'c' } as Record<number, string>)[r.roster_id] ?? null }))
  const followed = picks.map((p) => ({ ...p, roster_id: ({ 1: 1, 2: 2, 3: 5, 4: 3, 5: 4, 6: 6 } as Record<number, number>)[p.draft_slot]! }))

  it('🛑 lets week 1 overrule a drafter who now runs another team', () => {
    expect(settledDraftSlots(order, moved).get(3)).toBe('5')
    const out = restore({ rosters: moved, picks: followed })
    for (const slot of [1, 2, 3, 4, 5, 6]) expect(teamsOfSlot(out, slot).map(String), `slot ${slot}`).toEqual([String(slot)])
    expect(out.find((p) => p.player_id === 's3r1')).toMatchObject({ roster_id: '3', provider_roster_id: 5 })
  })

  it('⚠ and needs nearly all of the slot\'s players on that one team to do it', () => {
    // Three of five on another team is a couple of trades, and two known players are not enough to say anything.
    const traded = new Map(holdersOfDraftedPlayers(week1, rosters)).set('s1r1', '4').set('s1r2', '4').set('s1r3', '4')
    expect(teamsOfSlot(restore({ heldBy: traded }), 1)).toEqual([1])
    const barely = new Map([...holdersOfDraftedPlayers(week1, moved)].filter(([player]) => !player.startsWith('s3') || player === 's3r1' || player === 's3r2'))
    expect(teamsOfSlot(restore({ rosters: moved, picks: followed, heldBy: barely }), 3)).toEqual([5])
  })

  it('gives the last slot to the last team when nothing says otherwise', () => {
    const heldBy = new Map([...holdersOfDraftedPlayers(week1, rosters)].filter(([player]) => !player.startsWith('s6')))
    expect(teamsOfSlot(restore({ heldBy }), 6)).toEqual(['6'])
  })

  it('⚠ names no team for a slot the players do not settle, rather than repeating Sleeper', () => {
    const none = restore({ heldBy: new Map() })
    expect(teamsOfSlot(none, 4)).toEqual([null])
    expect(none.find((p) => p.player_id === 's4r1')).toMatchObject({ roster_id: null, provider_roster_id: 5 })
    // All five of slot 6's players sat on settled teams in week 1: not even being the last pair makes it team 6's.
    const heldBy = new Map(holdersOfDraftedPlayers(week1, rosters))
    for (const round of ROUNDS) heldBy.set(`s6r${round}`, '1')
    expect(teamsOfSlot(restore({ heldBy }), 6)).toEqual([null])
  })
})

describe('where the drafted players were', () => {
  it('is week 1, and the rosters as they stand only before there is one', () => {
    expect(holdersOfDraftedPlayers([{ roster_id: 2, players: ['x', 'y'] }], [{ roster_id: 1, players: ['x'] }])).toEqual(new Map([['x', '2'], ['y', '2']]))
    expect(holdersOfDraftedPlayers([{ roster_id: 2, players: null }], [{ roster_id: 1, players: ['x'] }])).toEqual(new Map([['x', '1']]))
  })
})

describe('storedDraftNeedsTeams', () => {
  const archiveDraft = { status: 'complete', draftOrder: order, observedSeasonRosters: rosters }
  it('is a finished draft with teams its drafters left, not checked yet', () => {
    expect(storedDraftNeedsTeams({ archiveDraft })).toBe(true)
    expect(storedDraftNeedsTeams({ archiveDraft: { ...archiveDraft, teamsRestored: DRAFT_TEAMS_RULE } })).toBe(false)
    // Checked by the first version of the rules, which trusted every drafter who still ran a team: read once more.
    expect(storedDraftNeedsTeams({ archiveDraft: { ...archiveDraft, teamsRestored: true } })).toBe(true)
    expect(storedDraftNeedsTeams({ archiveDraft: { ...archiveDraft, status: 'drafting' } })).toBe(false)
    expect(storedDraftNeedsTeams({ selectionRosterId: '4' })).toBe(false)
    expect(storedDraftNeedsTeams(null)).toBe(false)
  })
})

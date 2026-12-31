import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { FORMAT_GUIDES } from '@/lib/league/whats-next/formatPhaseGuides'
import { fillTemplate, resolveWhatsNext } from '@/lib/league/whats-next/resolveWhatsNext'
import {
  bigBrotherFacts,
  guillotineFacts,
  importedFacts,
  lifecycleFacts,
  pirateFacts,
  survivorFacts,
  whatsNextFormatFor,
  zombieFacts,
} from '@/lib/league/whats-next/adapters'
import { FORMAT_WALKTHROUGHS } from '@/lib/league/whats-next/formatWalkthroughs'
import type { WhatsNextFacts, WhatsNextFormatId } from '@/lib/league/whats-next/types'

const NOW = Date.parse('2026-11-10T12:00:00Z')
const LATER = '2026-11-11T18:00:00.000Z'

/**
 * The engine's own phase union, read from source: a phase added to BigBrotherWeekPhase without a
 * guide here would otherwise render no banner at all, silently.
 */
function bigBrotherWeekPhases(): string[] {
  const src = readFileSync(path.join(process.cwd(), 'lib/big-brother/types.ts'), 'utf8')
  const block = src.match(/export type BigBrotherWeekPhase =([\s\S]*?)\r?\n\r?\n/)
  expect(block, 'BigBrotherWeekPhase union not found').not.toBeNull()
  return [...block![1].matchAll(/'([A-Z_]+)'/g)].map((m) => m[1])
}

describe('phase config', () => {
  it('covers every Big Brother week phase the engine can store', () => {
    const phases = bigBrotherWeekPhases()
    expect(phases.length).toBeGreaterThanOrEqual(13)
    for (const phase of phases) expect(FORMAT_GUIDES.big_brother.phases[phase], phase).toBeDefined()
  })

  it('gives every phase of every format copy for all three audiences, with no raw placeholder left', () => {
    for (const [format, guide] of Object.entries(FORMAT_GUIDES)) {
      for (const [phase, g] of Object.entries(guide.phases)) {
        const label = `${format}.${phase}`
        expect(g.title, label).toBeTruthy()
        expect(g.commissionerMessage, label).toBeTruthy()
        expect(g.memberMessage, label).toBeTruthy()
        if (g.actor === 'viewer_decides' || g.actor === 'commissioner') expect(g.actorMessage, label).toBeTruthy()
        if (g.actor === 'viewer_decides') expect(g.action, `${label} needs a button for the manager who acts`).toBeDefined()

        // Every audience, with NO vars at all: fallbacks must cover every placeholder.
        const facts: WhatsNextFacts = { format: format as WhatsNextFormatId, phase }
        for (const viewer of [{ isCommissioner: true }, { isCommissioner: false }]) {
          for (const extra of [{}, { viewerIsActor: true }, { viewerIsInvolved: true }]) {
            const view = resolveWhatsNext({ ...facts, ...extra }, viewer)!
            for (const text of [view.title, view.message, view.waitingOn ?? '', view.commissionerNote ?? '', view.action?.label ?? '']) {
              expect(text, `${label}: "${text}"`).not.toMatch(/[{}]/)
            }
          }
        }
      }
    }
  })

  it('has a 3–5 step walkthrough for every format except plain redraft and imported leagues', () => {
    for (const format of Object.keys(FORMAT_GUIDES) as WhatsNextFormatId[]) {
      if (format === 'redraft' || format === 'imported') continue
      const w = FORMAT_WALKTHROUGHS[format]
      expect(w, format).toBeDefined()
      expect(w!.steps.length, format).toBeGreaterThanOrEqual(3)
      expect(w!.steps.length, format).toBeLessThanOrEqual(5)
    }
  })
})

describe('fillTemplate', () => {
  it('drops a "Week {week}" with no week rather than printing "Week :"', () => {
    expect(fillTemplate('Week {week}: the HOH competition is on', {})).toBe('The HOH competition is on')
    expect(fillTemplate('Playoffs: Week {week}', {})).toBe('Playoffs')
    expect(fillTemplate('Week {week} is over', { week: '4' })).toBe('Week 4 is over')
  })
})

// ── Big Brother: the case the feedback was about ─────────────────────────────────────────────

function bbSummary(phase: string, { cycle: cycleOver, ...over }: Record<string, unknown> = {}) {
  return {
    cycle: {
      id: 'c1', week: 3, phase,
      hohRosterId: 'mike', nominee1RosterId: 'ann', nominee2RosterId: 'bo',
      vetoWinnerRosterId: null, vetoParticipantRosterIds: ['mike', 'ann', 'bo', 'cy'], vetoUsed: false,
      vetoSavedRosterId: null, replacementNomineeRosterId: null, evictedRosterId: null,
      voteDeadlineAt: LATER, voteOpenedAt: null, closedAt: null,
      ...(cycleOver as object),
    },
    finalNomineeRosterIds: [],
    jury: [], finalists: [],
    ballot: null,
    myRosterId: 'me',
    myStatus: 'SAFE',
    rosterDisplayNames: { mike: 'Mike', ann: 'Ann', bo: 'Bo', cy: 'Cy', me: 'Me' },
    ...over,
  }
}

describe('Big Brother', () => {
  it('after HOH is chosen, tells everyone else to wait on the HOH by name', () => {
    const view = resolveWhatsNext(bigBrotherFacts(bbSummary('NOMINATION_OPEN'), NOW)!, { isCommissioner: false })!
    expect(view.title).toBe('HOH has been chosen: Mike')
    expect(view.status).toBe('wait')
    expect(view.message).toBe('Waiting on Mike (HOH) to nominate 2 houseguests. Nothing to do yet.')
    expect(view.waitingOn).toBe('Mike (HOH)')
    expect(view.action).toBeNull()
  })

  it('tells the HOH it is their turn, with a button to nominations', () => {
    const view = resolveWhatsNext(bigBrotherFacts(bbSummary('NOMINATION_OPEN', { myRosterId: 'mike' }), NOW)!, { isCommissioner: false })!
    expect(view.status).toBe('act')
    expect(view.message).toBe('Your turn: nominate 2 houseguests for eviction.')
    expect(view.action).toEqual({ tab: 'bb_hoh', label: 'Make nominations' })
    expect(view.waitingOn).toBeNull()
    expect(view.shared).toBe(false) // the league is waiting on this manager: "Your turn"
  })

  it('gives the commissioner the fallback rule, not the member line', () => {
    const view = resolveWhatsNext(bigBrotherFacts(bbSummary('NOMINATION_OPEN'), NOW)!, { isCommissioner: true })!
    expect(view.role).toBe('commissioner')
    expect(view.message).toMatch(/fallback rule nominates/)
  })

  it('asks a voter to vote and tells a nominee they are on the block', () => {
    const voter = bigBrotherFacts(bbSummary('VOTING_OPEN', { ballot: { canVote: true, voteDeadlineAt: LATER, closed: false } }), NOW)!
    const v = resolveWhatsNext(voter, { isCommissioner: false })!
    expect(v.status).toBe('act')
    expect(v.action?.tab).toBe('bb_voting')
    expect(v.deadlineIso).toBe(LATER)

    const nominee = resolveWhatsNext(bigBrotherFacts(bbSummary('VOTING_OPEN', { myRosterId: 'ann' }), NOW)!, { isCommissioner: false })!
    expect(nominee.role).toBe('involved')
    expect(nominee.message).toMatch(/^You're on the block/)
  })

  it('says the vote is in once the houseguest has voted, instead of asking again', () => {
    const voted = bigBrotherFacts(bbSummary('VOTING_OPEN', { ballot: { canVote: true, hasVoted: true, voteDeadlineAt: LATER, closed: false } }), NOW)!
    const v = resolveWhatsNext(voted, { isCommissioner: false })!
    expect(v.status).toBe('done')
    expect(v.message).toBe('Your eviction vote is in. The result is announced when voting closes.')
    expect(v.action).toBeNull()
    // A payload without the flag (older server) still asks, rather than guessing done.
    const old = bigBrotherFacts(bbSummary('VOTING_OPEN', { ballot: { canVote: true, voteDeadlineAt: LATER, closed: false } }), NOW)!
    expect(resolveWhatsNext(old, { isCommissioner: false })!.status).toBe('act')
  })

  it('names the veto holder and hands them the decision', () => {
    const s = bbSummary('VETO_DECISION_OPEN', { cycle: { vetoWinnerRosterId: 'cy' } })
    expect(resolveWhatsNext(bigBrotherFacts(s, NOW)!, { isCommissioner: false })!.title).toBe('Cy won the Power of Veto')
    const holder = resolveWhatsNext(bigBrotherFacts({ ...s, myRosterId: 'cy' }, NOW)!, { isCommissioner: false })!
    expect(holder.status).toBe('act')
    expect(holder.action?.tab).toBe('bb_veto')
  })

  it('before the draft, waits on nobody: the house opens on its own', () => {
    const facts = bigBrotherFacts({ cycle: null, rosterDisplayNames: {}, home: { stage: 'waiting_for_draft' } }, NOW)!
    expect(facts.phase).toBe('PRE_SEASON')
    const boss = resolveWhatsNext(facts, { isCommissioner: true })!
    expect(boss.status).toBe('wait')
    expect(boss.message).toMatch(/starts on its own/)
    expect(resolveWhatsNext(facts, { isCommissioner: false })!.waitingOn).toBeNull()
  })

  it('a house run by hand waits on the commissioner and gives them Big Brother command', () => {
    const facts = bigBrotherFacts({ cycle: null, rosterDisplayNames: {}, home: { stage: 'by_hand' } }, NOW)!
    expect(resolveWhatsNext(facts, { isCommissioner: true })!.action?.tab).toBe('bb_command')
    expect(resolveWhatsNext(facts, { isCommissioner: false })!.waitingOn).toBe('The commissioner')
  })

  it('at the finale, asks a juror to vote even though the last round evicted somebody', () => {
    const s = bbSummary('JURY_UPDATE', { cycle: { evictedRosterId: 'bo' }, jury: [{ rosterId: 'me' }], finalists: [{ rosterId: 'mike' }, { rosterId: 'ann' }], home: { stage: 'playing', finaleClosesAt: LATER } })
    const juror = resolveWhatsNext(bigBrotherFacts(s, NOW)!, { isCommissioner: false })!
    expect(juror.status).toBe('act')
    expect(juror.action?.tab).toBe('bb_jury')
    expect(juror.deadlineIso).toBe(LATER)
  })

  it('once the winner is published, says who won and asks for nothing', () => {
    const s = bbSummary('JURY_UPDATE', { cycle: { evictedRosterId: 'bo' }, jury: [{ rosterId: 'me' }], finalists: [{ rosterId: 'mike' }, { rosterId: 'ann' }], home: { stage: 'playing', winnerRosterId: 'mike' } })
    const view = resolveWhatsNext(bigBrotherFacts(s, NOW)!, { isCommissioner: false })!
    expect(view.title).toBe('Mike won the house')
    expect(view.status).not.toBe('act')
    expect(view.action).toBeNull()
  })

  it('automatic phases never tell anyone it is their turn', () => {
    for (const phase of ['HOH_OPEN', 'VETO_DRAW', 'VOTING_LOCKED', 'EVICTION_RESOLVED']) {
      const view = resolveWhatsNext(bigBrotherFacts(bbSummary(phase, { myRosterId: 'mike' }), NOW)!, { isCommissioner: false })!
      expect(view.status, phase).toBe('wait')
    }
  })
})

// ── Other formats ────────────────────────────────────────────────────────────────────────────

describe('Survivor', () => {
  const base = {
    currentWeek: 4, merged: false, myRosterId: 'me', myTribeId: 't1',
    tribes: [{ id: 't1', name: 'Tagi', members: [] }, { id: 't2', name: 'Pagong', members: [] }],
    challenges: [], jury: [], votedOutHistory: [], exileLeagueId: null, rosterDisplayNames: {},
  }
  it('sends the attending tribe to vote and tells the other tribe it is safe', () => {
    const council = { id: 'k', week: 4, phase: 'pre_merge', attendingTribeId: 't1', voteDeadlineAt: LATER, closedAt: null }
    const mine = resolveWhatsNext(survivorFacts({ ...base, council }, NOW)!, { isCommissioner: false })!
    expect(mine.status).toBe('act')
    expect(mine.title).toBe('Tribal Council: Tagi is voting')
    const other = resolveWhatsNext(survivorFacts({ ...base, myTribeId: 't2', council }, NOW)!, { isCommissioner: false })!
    expect(other.status).toBe('wait')
    expect(other.message).toMatch(/You are safe this round/)
  })
  it('says a castaway’s Tribal Council vote is in', () => {
    const council = { id: 'k', week: 4, phase: 'pre_merge', attendingTribeId: 't1', voteDeadlineAt: LATER, closedAt: null }
    const view = resolveWhatsNext(survivorFacts({ ...base, council, myCouncilVoteSubmitted: true }, NOW)!, { isCommissioner: false })!
    expect(view.status).toBe('done')
    expect(view.message).toBe('Your vote is in. The castaway voted out is revealed when votes close.')
  })
  it('marks a juror who has voted as done', () => {
    const finale = { open: true, closed: false, finalists: [{ rosterId: 'a' }], juryVotesSubmitted: 3, juryVotesRequired: 7, winnerRosterId: null, myJuryVote: { finalistRosterId: 'a', submittedAt: LATER } }
    const view = resolveWhatsNext(survivorFacts({ ...base, council: null, jury: [{ rosterId: 'me', votedOutWeek: 6 }], finale }, NOW)!, { isCommissioner: false })!
    expect(view.status).toBe('done')
  })
})

describe('Zombie, Guillotine, Pirate', () => {
  it('Zombie advice follows the viewer’s role', () => {
    const view = resolveWhatsNext(zombieFacts({ league: { status: 'active' }, week: 5, survivors: [1, 2, 3], myStatus: 'Zombie' })!, { isCommissioner: false })!
    expect(view.title).toBe('Week 5: 3 survivors left')
    expect(view.message).toMatch(/You're a zombie/)
  })
  it('Guillotine warns a team on the chop line', () => {
    const tiers = [{ rosterId: 'me', tier: 'chop_zone', pointsFromChopZone: 0 }, { rosterId: 'x', tier: 'safe', pointsFromChopZone: 12 }]
    const view = resolveWhatsNext(guillotineFacts({ weekOrPeriod: 6, dangerTiers: tiers, myRosterId: 'me', home: { aliveCount: 8 }, config: { eliminationStartWeek: 2, teamsPerChop: 1 } }, NOW)!, { isCommissioner: false })!
    expect(view.message).toMatch(/on the chop line/)
  })
  it('🛑 a Guilly league that has drafted is not "pre-season" just because nobody has scored yet', () => {
    const field = [{ rosterId: 'me', displayName: 'Mine' }, { rosterId: 'x', displayName: 'X' }, { rosterId: 'y', displayName: 'Y' }, { rosterId: 'z', displayName: 'Z' }]
    const facts = guillotineFacts({ weekOrPeriod: 6, dangerTiers: [], survivalStandings: [], field, myRosterId: 'me', home: { aliveCount: 4 }, config: { eliminationStartWeek: 6, teamsPerChop: 1 } }, NOW)!
    expect(facts.phase).toBe('chop_week')
    const view = resolveWhatsNext(facts, { isCommissioner: true })!
    expect(view.title).toBe('Week 6: 4 teams left')
    expect(view.title).not.toMatch(/not started/)
    // Before chops start it says when they do.
    expect(guillotineFacts({ weekOrPeriod: 3, dangerTiers: [], field, config: { eliminationStartWeek: 6 } }, NOW)!.phase).toBe('before_chops')
  })
  it('🛑 a drafted league whose calendar week is before the first chop week is "chops start", not "Week 7: 4 teams left"', () => {
    const field = [{ rosterId: 'me', displayName: 'Mine' }, { rosterId: 'x', displayName: 'X' }]
    const facts = guillotineFacts({ weekOrPeriod: 7, calendarWeek: 6, dangerTiers: [], field, config: { eliminationStartWeek: 7 } }, NOW)!
    expect(facts.phase).toBe('before_chops')
    expect(facts.week).toBe(6)
  })
  it('[control] with no field (no draft yet) it is still pre-season', () => {
    expect(guillotineFacts({ weekOrPeriod: 1, dangerTiers: [], survivalStandings: [], config: { eliminationStartWeek: 1 } }, NOW)!.phase).toBe('pre_season')
  })
  it('Pirate hands the winning manager the claim', () => {
    const payload = { week: 3, myRosterId: 'w', rosters: [{ id: 'w', name: 'Wolves' }, { id: 'l', name: 'Lambs' }], claims: [{ status: 'awaiting_selection', winnerRosterId: 'w', loserRosterId: 'l', selectionDeadlineAt: LATER }] }
    const view = resolveWhatsNext(pirateFacts(payload, NOW)!, { isCommissioner: false })!
    expect(view.status).toBe('act')
    expect(view.message).toBe('Your turn: you won your matchup. Choose the player you take from Lambs.')
  })
})

describe('season lifecycle', () => {
  it('counts down to a scheduled draft', () => {
    const facts = lifecycleFacts('redraft', { id: 'L1', lifecycleState: 'pre_draft' }, LATER, NOW)
    expect(facts.phase).toBe('draft_scheduled')
    expect(facts.deadlineIso).toBe(LATER)
    // Every manager gets ready for the draft, so it is a shared task ("To do"), not "Your turn".
    expect(resolveWhatsNext(facts, { isCommissioner: false })!.shared).toBe(true)
  })
  it('links a live draft to the draft room', () => {
    const view = resolveWhatsNext(lifecycleFacts('dynasty', { id: 'L 1', lifecycleState: 'drafting' }, null, NOW), { isCommissioner: false })!
    expect(view.action?.href).toBe('/league/L%201/draft')
  })
  it('does not tell a non-playing host to set a lineup', () => {
    const view = resolveWhatsNext(lifecycleFacts('redraft', { id: 'L', lifecycleState: 'in_season', currentWeek: 5 }, null, NOW), { isCommissioner: true, hasTeam: false })!
    expect(view.role).toBe('commissioner')
  })
})

describe('whatsNextFormatFor', () => {
  it('maps every league shape to its guide', () => {
    expect(whatsNextFormatFor({ leagueType: 'big_brother' })).toBe('big_brother')
    expect(whatsNextFormatFor({ leagueVariant: 'survivor' })).toBe('survivor')
    expect(whatsNextFormatFor({ leagueVariant: 'zombie' })).toBe('zombie')
    expect(whatsNextFormatFor({ guillotineMode: true })).toBe('guillotine')
    expect(whatsNextFormatFor({ leagueType: 'pirate' })).toBe('pirate')
    expect(whatsNextFormatFor({ leagueVariant: 'tournament_mode' })).toBe('tournament')
    expect(whatsNextFormatFor({ bestBallMode: true })).toBe('best_ball')
    expect(whatsNextFormatFor({ leagueVariant: 'merged_devy_c2c' })).toBe('c2c')
    expect(whatsNextFormatFor({ leagueVariant: 'devy_dynasty' })).toBe('devy')
    expect(whatsNextFormatFor({ leagueType: 'salary_cap' })).toBe('salary_cap')
    expect(whatsNextFormatFor({ leagueVariant: 'DYNASTY_IDP' })).toBe('idp')
    expect(whatsNextFormatFor({ leagueType: 'keeper' })).toBe('keeper')
    expect(whatsNextFormatFor({ isDynasty: true })).toBe('dynasty')
    expect(whatsNextFormatFor({ leagueType: 'redraft' })).toBe('redraft')
  })
})

describe('imported leagues', () => {
  const sleeper = (status: string | null) => ({ platform: 'sleeper', sourceLeagueId: '1180000000000000000', season: 2026, name: 'Dynasty Dragons', status })

  it('sends an in-season manager to the lineup screen on the host, in a new tab', () => {
    const view = resolveWhatsNext(importedFacts(sleeper('in_season'), null, NOW), { isCommissioner: false })!
    expect(view.formatLabel).toBe('Sleeper')
    expect(view.message).toBe('Set your lineup on Sleeper before your players lock. AllFantasy picks it up on the next sync.')
    expect(view.action).toMatchObject({ external: true, href: 'https://sleeper.com/leagues/1180000000000000000/team', label: 'Set my lineup on Sleeper' })
    expect(view.title).not.toMatch(/Week/) // an imported season's week defaults to 1
  })

  it('🛑 never asks a best ball manager to set a lineup', () => {
    for (const isCommissioner of [true, false]) {
      const view = resolveWhatsNext(importedFacts({ ...sleeper('in_season'), bestBall: true }, null, NOW), { isCommissioner })!
      expect(view.status).toBe('wait')
      expect(`${view.message} ${view.action?.label}`).not.toMatch(/set (my|your) lineup/i)
      expect(view.action).toMatchObject({ external: true, label: 'Open on Sleeper' })
    }
    const member = resolveWhatsNext(importedFacts({ ...sleeper('in_season'), bestBall: true }, null, NOW), { isCommissioner: false })!
    expect(member.message).toBe('This is a best ball league, so Sleeper picks your best lineup each week. There is nothing to set.')
    // Sleeper calls the bracket weeks `post_season`, and picks the lineups then too.
    expect(importedFacts({ ...sleeper('post_season'), bestBall: true }, null, NOW).phase).toBe('in_season_best_ball')
    // Only the season is different: a best ball league drafts like any other.
    expect(importedFacts({ ...sleeper('drafting'), bestBall: true }, null, NOW).phase).toBe('drafting')
  })

  it('says the playoffs are on when Sleeper reports post_season, instead of the no-status message', () => {
    const view = resolveWhatsNext(importedFacts(sleeper('post_season'), null, NOW), { isCommissioner: false })!
    expect(view.title).toBe('The playoffs are on')
    expect(view.message).toBe('If you made the playoffs, set your lineup on Sleeper before your players lock.')
    expect(view.action).toMatchObject({ external: true, href: 'https://sleeper.com/leagues/1180000000000000000/team', label: 'Set my lineup on Sleeper' })
  })

  it('🛑 never names playoffs in a Guilly league, which ends with the last team standing', () => {
    for (const bestBall of [true, false]) for (const isCommissioner of [true, false]) {
      const view = resolveWhatsNext(importedFacts({ ...sleeper('post_season'), guillotine: true, bestBall }, null, NOW), { isCommissioner })!
      expect(view.title).toBe('The season is on')
      expect(JSON.stringify(view)).not.toMatch(/playoff/i)
    }
    // ESPN and Yahoo keep `in_season` and send the week instead, which reads as playoffs from there on.
    const espn = { platform: 'espn', sourceLeagueId: '555', sport: 'NFL', season: 2026, status: 'in_season', settings: { current_week: 16, regular_season_length: 14, playoff_team_count: 6 } }
    expect(importedFacts(espn, null, NOW).phase).toBe('playoffs')
    expect(importedFacts({ ...espn, guillotine: true }, null, NOW).phase).toBe('in_season')
    expect(importedFacts({ ...espn, bestBall: true }, null, NOW).phase).toBe('in_season_best_ball')
  })

  it('says the playoffs are on for a host that only sends the week, matching the season steps', () => {
    const espn = (current_week: number) => ({
      platform: 'espn', sourceLeagueId: '555', sport: 'NFL', season: 2026, status: 'in_season',
      settings: { current_week, regular_season_length: 14, playoff_team_count: 6 },
    })
    expect(resolveWhatsNext(importedFacts(espn(14), null, NOW), { isCommissioner: false })!.title).toBe('The season is on')
    expect(resolveWhatsNext(importedFacts(espn(15), null, NOW), { isCommissioner: false })!.title).toBe('The playoffs are on')
    const finished = { ...espn(17), status: 'complete' }
    expect(resolveWhatsNext(importedFacts(finished, null, NOW), { isCommissioner: false })!.title).toBe('The season is over')
  })

  it('does not call a league with no reported status "getting ready"', () => {
    const view = resolveWhatsNext(importedFacts({ platform: 'espn', sourceLeagueId: '555', season: 2026, status: null }, null, NOW), { isCommissioner: false })!
    expect(view.phase).toBe('unknown')
    expect(view.title).toBe('Your ESPN league')
    expect(view.action?.href).toMatch(/^https:\/\/fantasy\.espn\.com\//)
  })

  it('waits on the commissioner to schedule the draft, then counts down to it', () => {
    const waiting = resolveWhatsNext(importedFacts(sleeper('pre_draft'), null, NOW), { isCommissioner: false })!
    expect(waiting.waitingOn).toBe('The commissioner')
    const scheduled = importedFacts(sleeper('pre_draft'), LATER, NOW)
    expect(scheduled.phase).toBe('draft_scheduled')
    expect(scheduled.deadlineIso).toBe(LATER)
  })

  it('names MFL short and drops a host link that is not https', () => {
    expect(importedFacts({ platform: 'mfl', sourceLeagueId: '12345', status: 'in_season' }, null, NOW).formatLabel).toBe('MFL')
    const bad = resolveWhatsNext({ format: 'imported', phase: 'in_season', vars: { platform: 'Sleeper', hostLineupUrl: 'javascript:alert(1)' } }, { isCommissioner: false })!
    expect(bad.action).toBeNull()
    const none = resolveWhatsNext({ format: 'imported', phase: 'in_season' }, { isCommissioner: false })!
    expect(none.action).toBeNull()
    expect(none.message).toBe('Set your lineup on the host platform before your players lock. AllFantasy picks it up on the next sync.')
  })
})

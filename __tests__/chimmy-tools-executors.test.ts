import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  standings: vi.fn(),
  h2h: vi.fn(),
  upcoming: vi.fn(),
  leaders: vi.fn(),
  findLeague: vi.fn(),
  tradeBlock: vi.fn(),
  injuries: vi.fn(),
  tradeHistory: vi.fn(),
  seasonRecap: vi.fn(),
}))

vi.mock('@/lib/chimmy/seasonRecapGrounding', () => ({ buildSeasonRecapGrounding: h.seasonRecap }))

vi.mock('@/lib/chimmy-trade/leagueTradeHistoryGrounding', () => ({
  buildLeagueTradeHistoryOutcome: h.tradeHistory,
  TOOL_TRADES_SHOWN: 30,
  TOOL_TRADE_SCAN_LIMIT: 600,
}))

vi.mock('@/lib/chimmy/tools/myRosterInjuriesTool', () => ({ buildMyRosterInjuriesContext: h.injuries }))

vi.mock('@/lib/chimmy/tradeBlockGrounding', () => ({ buildTradeBlockContext: h.tradeBlock }))

vi.mock('@/lib/chimmy/leagueStandingsGrounding', () => ({
  buildLeagueStandingsContext: h.standings,
}))
vi.mock('@/lib/chimmy/headToHeadGrounding', () => ({ buildHeadToHeadGrounding: h.h2h }))
vi.mock('@/lib/ai/upcomingGames', () => ({ findUpcomingGames: h.upcoming }))
vi.mock('@/lib/live/playerStatLeaders', async () => {
  const actual = await vi.importActual<typeof import('@/lib/live/playerStatLeaders')>(
    '@/lib/live/playerStatLeaders',
  )
  return { ...actual, readStatLeaders: h.leaders }
})
vi.mock('@/lib/chimmy/tools/leagueByName', () => ({ findLeagueByName: h.findLeague }))

import { CHIMMY_TOOL_SPECS, executeChimmyTool } from '@/lib/chimmy/tools/chimmyTools'

const CTX = { leagueId: 'l1', userId: 'u1' }

beforeEach(() => {
  vi.clearAllMocks()
  h.standings.mockResolvedValue('STANDINGS: 1. Casey 3-0')
  h.h2h.mockResolvedValue({ text: 'HEAD-TO-HEAD: Casey leads Jordan 3-1' })
  h.upcoming.mockResolvedValue({ games: [] })
  h.leaders.mockResolvedValue({ leaders: [], eventsScanned: 0 })
})

describe('tool specs', () => {
  /* A model that can name a league id can name somebody else's. */
  it('never lets the model choose the league', () => {
    const json = JSON.stringify(CHIMMY_TOOL_SPECS)
    expect(json).not.toContain('leagueId')
    expect(json).not.toContain('userId')
  })

  it('exposes only read-only lookups', () => {
    const names = CHIMMY_TOOL_SPECS.map((t) => t.function.name)
    expect(names).toEqual([
      // Authorized archive read only; no model-selected league or write action.
      'get_my_brackets',
      'get_bracket_entry',
      'get_draft_analysis',
      'get_league_trade_activity',
      /*
       * A leaguemate's record as FACTS (lib/chimmy/managerRecordGrounding.ts, 2026-11-16): the same
       * Competitive Edge record the manager card and the commissioner's screen read. SELECT-only over the
       * membership-proven league; without the plan it returns a lock note and no history at all.
       */
      'get_manager_record',
      /*
       * ⚠ ADDED WHEN THE TOOL WAS. This list is hardcoded and ordered, so
       * shipping `find_league_by_name` turned it red — the assertion's job is to
       * make a new tool a deliberate edit, and that worked exactly as intended.
       * It stays a literal list on purpose: deriving it from CHIMMY_TOOL_SPECS
       * would assert the specs against themselves and could never catch a
       * write-capable tool being added.
       */
      'find_league_by_name',
      /*
       * Find a League search: public listings with open seats, the same discovery read the page
       * uses. Reads no league of the user's and takes no id — only their words.
       */
      'find_open_leagues',
      /*
       * Reads the user's OWN team, resolved through LeagueTeam.claimedByUserId
       * from the session — no id crosses the model boundary. Read-only, and it
       * returns roster facts with no projections attached.
       */
      'get_my_rosters',
      'get_my_roster',
      /*
       * Subtracts the league's own rosters from our published value set. Reads
       * only rows the session already reaches, writes nothing, and returns a
       * ranking — never a claim that a player can be added.
       */
      'get_available_players',
      /*
       * FAAB bid sizing for the user's OWN team (claimed seat, session league). Reads rosters,
       * market values and the user's `faabRemaining`, runs the pure `allocateFaabAcrossPool`, and
       * writes nothing. It returns ceilings to consider, never a placed bid.
       */
      'get_faab_bid_plan',
      /*
       * One player's published market value, by NAME. Reads only
       * `allFantasyMarketPlayerValue` rows already marked published, writes
       * nothing, and takes no league — a house value is the same number for
       * every user, so unlike its neighbours it needs no session scope at all.
       */
      'get_player_value',
      /*
       * One player's projection, by NAME. Reads `AFProjectionSnapshot` through
       * `findAfProjectionsByName`, writes nothing, and takes no league — a
       * projection is the same number for every user.
       */
      'get_player_projection',
      /*
       * WHY a value is what it is. Runs `explainPlayerValue` — the same function
       * `normalizedPlayerValue` returns its result from — over rows it reads, and
       * writes nothing. Takes no league, which is why it says in its own output
       * that the scarcity term is a default.
       */
      'explain_value',
      'get_league_standings',
      'get_head_to_head',
      /*
       * A finished season's recap (2026-12-15): the stored recap the season recap page draws, read
       * through `getSeasonRecap` for the membership-proven league. SELECT-only; it computes an
       * unstored recap in memory and writes nothing.
       */
      'get_season_recap',
      /*
       * Commissioner league health (2026-11-23): the Commissioner Hub's health engine over Commissioner OS's snapshot,
       * gated on the 'view' commissioner check before anything is read. SELECT-only; writes nothing.
       */
      'get_league_health',
      /*
       * The league's trade block — only what managers marked in AllFantasy, because Sleeper does
       * not share its own. Reads `trade_block_entries` for the session's league and writes
       * nothing; the marking itself is the player card's, never the model's.
       */
      'get_trade_block',
      /*
       * Completed trades, itemized with both managers. SELECT-only over `LeagueTrade` for the
       * membership-proven league, plus the FROZEN original grades already in
       * `trade_analysis_snapshots` — it reads them and never takes one. The model's filters narrow
       * the read and never name a league.
       */
      'get_league_trade_history',
      'get_current_draft_board',
      // AF Pro: reads the board and the room's rankings; writes nothing.
      'get_draft_pick_outlook',
      /*
       * 🛑 ON THIS LIST ONLY BECAUSE IT WRITES NOTHING, like the other propose tools: it returns prose and
       * a confirm card; the queue is saved only by /api/chimmy/actions/confirm after the user's tap.
       */
      'propose_draft_queue_change',
      'get_selected_league_rules',
      'get_real_game_results',
      'get_upcoming_games',
      /*
       * The ONLY tool here that spans every league at once, and the only one
       * that needs no league in scope — see myStartersPlayingTool.ts for the
       * production question ("how many leagues do I have players playing
       * tonight?") that no tool could answer. Still read-only, and still scoped
       * by the SESSION's userId: it reaches leagues only through
       * `listMemberLeagues`, never from anything the model supplied.
       */
      'get_my_starters_playing',
      /*
       * Cross-league injury designations for the user's OWN rosters. Read-only, session-scoped
       * through `listMemberLeagues` like the tool above, and takes only an optional sport.
       */
      'get_my_injuries',
      'get_stat_leaders',
      /*
       * Real-world NFL / college football stats (lib/chimmy/tools/realStatsTools.ts). SELECT-only
       * over fantasy_stat_lines, player_game_stats, PlayerIdentityMap and the standings cache;
       * no league id, no session scope, and model text reaches SQL only as bound parameters.
       */
      'get_player_season_stats',
      'get_player_game_log',
      'get_season_stat_leaders',
      'get_real_standings',
      /*
       * The analyst tools (2026-09-24). Each RUNS an engine that already ships — the lineup fill,
       * the start/sit and waiver scenarios, the Trade Center evaluator, the Season Outlook
       * simulator, the Week board — over rows the session already reaches, and returns prose.
       * None writes: "optimize" computes a lineup, it never sets one (we hold no platform write
       * access). The first four need the membership-proven league; the last two fall back to
       * every league through `listMemberLeagues`, like get_my_starters_playing.
       */
      'optimize_my_lineup',
      'compare_start_options',
      'evaluate_trade',
      /*
       * Counters for ONE offer already waiting on the user (lib/chimmy-trade/pendingCounterOffers.ts): the
       * Trade Center's own counter engine, AF Pro depth. Returns prose; sends nothing — the user counters
       * themselves in the Trade Center or on Sleeper.
       */
      'suggest_counter_offer',
      /*
       * Trade IDEAS across the league in scope (lib/chimmy/tradeFinderGrounding.ts): every roster
       * priced as the player card prices it, partners and packages from the deterministic finder.
       * Proposes nothing to anyone — it returns prose, like evaluate_trade.
       */
      'find_trade_ideas',
      'evaluate_waiver_move',
      'get_playoff_outlook',
      'get_my_matchup',
      /* Current fantasy score in the session's selected league; read-only and membership scoped. */
      'get_live_fantasy_matchup',
      /* Played fantasy results from the signed-in manager's claimed team across stored seasons. */
      'get_fantasy_matchup_history',
      /*
       * League chat and the waiver wire (2026-09-25). Both SELECT-only and gated on the proven
       * league: the chat tool reads ONLY the public league channel of `LeagueChatMessage` (never a
       * DM, Huddle or private row — see __tests__/chimmy/tools/league-chat-tool.test.ts), and the
       * waiver tool reads the native engine's tables or what an import stored.
       */
      'get_league_chat',
      'get_waiver_status',
      /*
       * 🛑 THE TWO PROPOSE TOOLS ARE ON THIS LIST ONLY BECAUSE THEY WRITE NOTHING. Each returns
       * prose and adds a confirm card to the context; the lineup engine and the trade service are
       * reached only from /api/chimmy/actions/confirm, behind the user's tap and a signed token.
       * Pinned in __tests__/chimmy/actions/lineup-action.test.ts and trade-action.test.ts.
       */
      'propose_lineup_change',
      'propose_trade',
      'propose_automation_change',
      // Writes nothing: a settings confirm card; the save is the confirm route's, behind the commissioner's tap.
      'propose_league_rule_change',
      // Writes nothing: a music card; the user's browser plays it only when they tap.
      'play_music',
      // AF Pro: reads the user's OWN earlier Chimmy messages; writes nothing.
      'recall_past_chats',
    ])
    for (const n of names) expect(n).not.toMatch(/create|update|delete|send|post|set/i)
  })
})

describe('executeChimmyTool', () => {
  it('returns standings when they exist', async () => {
    expect(await executeChimmyTool('get_league_standings', {}, CTX)).toContain('Casey 3-0')
  })

  /* A finished season's recap (2026-12-15): the session's league and user, and the season only as a whole year. */
  describe('get_season_recap', () => {
    beforeEach(() => h.seasonRecap.mockResolvedValue('SEASON RECAP, 2025 season (finished).'))

    it('reads the session league for the session user, most recent season when none is named', async () => {
      expect(await executeChimmyTool('get_season_recap', {}, CTX)).toBe('SEASON RECAP, 2025 season (finished).')
      expect(h.seasonRecap).toHaveBeenCalledWith('l1', 'u1', null)
    })

    it('passes a named season on as a whole year, whether it arrives as a number or as text', async () => {
      await executeChimmyTool('get_season_recap', { season: 2024 }, CTX)
      await executeChimmyTool('get_season_recap', { season: '2023' }, CTX)
      await executeChimmyTool('get_season_recap', { season: 2022.9 }, CTX)
      await executeChimmyTool('get_season_recap', { season: 'last year' }, CTX)
      expect(h.seasonRecap.mock.calls.map((c) => c[2])).toEqual([2024, 2023, 2022, null])
    })

    it('ignores a league the model names: only the session league is ever read', async () => {
      await executeChimmyTool('get_season_recap', { leagueId: 'someone-elses', league_id: 'someone-elses' }, CTX)
      expect(h.seasonRecap).toHaveBeenCalledWith('l1', 'u1', null)
    })

    it('with no league selected, looks nothing up and says so', async () => {
      const out = await executeChimmyTool('get_season_recap', { season: 2024 }, { leagueId: null, userId: 'u1' })
      expect(out).toMatch(/NO LEAGUE IS SELECTED/)
      expect(h.seasonRecap).not.toHaveBeenCalled()
    })
  })

  /*
   * The core rule. Returning nothing invites the model to fill the gap from
   * general knowledge in the same voice it uses for grounded answers.
   */
  it('states absence in words rather than returning empty', async () => {
    h.standings.mockResolvedValue(null)
    h.h2h.mockResolvedValue(null)

    const standings = await executeChimmyTool('get_league_standings', {}, CTX)
    const rivalry = await executeChimmyTool('get_head_to_head', {}, CTX)

    expect(standings).toMatch(/no standings/i)
    expect(standings).toMatch(/do not estimate/i)
    expect(rivalry).toMatch(/no head-to-head/i)
    expect(rivalry.length).toBeGreaterThan(20)
  })

  it('says so when no league is in scope', async () => {
    const out = await executeChimmyTool('get_league_standings', {}, { leagueId: null, userId: null })
    expect(out).toMatch(/no league is selected/i)
    expect(h.standings).not.toHaveBeenCalled()
  })

  it('reads the trade block of the SESSION league only', async () => {
    h.tradeBlock.mockResolvedValue('Trade block (marked in AllFantasy), 1 player: Rashee Rice')
    expect(await executeChimmyTool('get_trade_block', { leagueId: 'somebody-elses' }, CTX)).toContain('Rashee Rice')
    expect(h.tradeBlock).toHaveBeenCalledWith('l1')
  })

  it('refuses the trade block with no league in scope', async () => {
    const out = await executeChimmyTool('get_trade_block', {}, { leagueId: null, userId: null })
    expect(out).toMatch(/no league is selected/i)
    expect(h.tradeBlock).not.toHaveBeenCalled()
  })

  it("reads completed trades of the SESSION league, passing the model's filters through", async () => {
    h.tradeHistory.mockResolvedValue({ kind: 'ok', text: 'TheCiege24 got [Mike Evans] from Layes23 for [2027 R1].' })
    const out = await executeChimmyTool(
      'get_league_trade_history',
      { leagueId: 'somebody-elses', manager: 'Layes23', season: '2026', player: 'Evans' },
      CTX,
    )
    expect(out).toContain('from Layes23')
    expect(h.tradeHistory).toHaveBeenCalledWith('l1', 'u1', {
      season: 2026,
      manager: 'Layes23',
      player: 'Evans',
      maxShown: 30,
      scanLimit: 600,
      frozenGrades: true,
    })
  })

  /*
   * The route holds an answer to the letters the tools gave (`tradeGradeCheck.ts`). A frozen original
   * this tool printed has to reach that list, or quoting it would be refused as an invented grade.
   */
  it('hands the frozen letters it prints to the route\'s trade-letter check', async () => {
    const tradeGrades: { letters: string[]; summary: string }[] = []
    h.tradeHistory.mockImplementation(async (_l: string, _u: string, q: { onGrade?: (g: { letters: string[]; summary: string }) => void }) => {
      q.onGrade?.({ letters: ['B', 'D'], summary: 'B for TheCiege24, D for Layes23.' })
      return { kind: 'ok', text: 'ok' }
    })
    await executeChimmyTool('get_league_trade_history', {}, { ...CTX, tradeGrades })
    expect(tradeGrades).toEqual([{ letters: ['B', 'D'], summary: 'B for TheCiege24, D for Layes23.' }])
  })

  /* "Only Sleeper syncs trades" must never come back to the reader as "this league never traded". */
  it('keeps "not synced" and "none on file" from reading as "no trades happened"', async () => {
    h.tradeHistory.mockResolvedValue({ kind: 'not-sleeper', platform: 'espn' })
    expect(await executeChimmyTool('get_league_trade_history', {}, CTX)).toMatch(/do NOT say the league has made no trades/)

    h.tradeHistory.mockResolvedValue({ kind: 'no-trade-rows', historyCount: 2 })
    expect(await executeChimmyTool('get_league_trade_history', {}, CTX)).toMatch(/not that none have happened/)
  })

  it('refuses trade history with no league in scope', async () => {
    const out = await executeChimmyTool('get_league_trade_history', {}, { leagueId: null, userId: null })
    expect(out).toMatch(/no league is selected/i)
    expect(h.tradeHistory).not.toHaveBeenCalled()
  })

  /*
   * An empty live feed is "no games on", not "nobody scored" — reporting a zero
   * would be a fabricated fact about the day.
   */
  it('distinguishes an empty feed from a genuine zero', async () => {
    h.leaders.mockResolvedValue({ leaders: [], eventsScanned: 0 })
    const empty = await executeChimmyTool('get_stat_leaders', { stat: 'touchdowns' }, CTX)
    expect(empty).toMatch(/NOT the same as nobody having scored/i)

    h.leaders.mockResolvedValue({ leaders: [], eventsScanned: 40 })
    const none = await executeChimmyTool('get_stat_leaders', { stat: 'touchdowns' }, CTX)
    expect(none).toMatch(/40 live plays/i)
  })

  it('labels stat leaders as a live window, not season totals', async () => {
    h.leaders.mockResolvedValue({
      leaders: [{ playerId: 'p1', playerName: 'Josh Allen', team: 'BUF', total: 2, stats: [] }],
      eventsScanned: 30,
    })

    const out = await executeChimmyTool('get_stat_leaders', { stat: 'TDs' }, CTX)

    expect(out).toContain('Josh Allen')
    expect(out).toMatch(/not season totals/i)
  })

  it('clamps the upcoming-games limit the model asks for', async () => {
    h.upcoming.mockResolvedValue({ games: [] })

    await executeChimmyTool('get_upcoming_games', { limit: 999 }, CTX)

    expect(h.upcoming.mock.calls[0][2]).toBe(10)
  })

  it('says so when nothing is scheduled', async () => {
    const out = await executeChimmyTool('get_upcoming_games', { sport: 'nfl', seasonType: 'pre' }, CTX)
    expect(out).toMatch(/no upcoming/i)
    expect(out).toMatch(/rather than naming a game/i)
  })

  it('ignores a season type it does not recognise', async () => {
    await executeChimmyTool('get_upcoming_games', { seasonType: 'playoffs' }, CTX)
    expect(h.upcoming.mock.calls[0][0].seasonType).toBeNull()
  })

  it('reports a failed lookup instead of letting it throw', async () => {
    h.standings.mockRejectedValue(new Error('db down'))
    const out = await executeChimmyTool('get_league_standings', {}, CTX)
    expect(out).toMatch(/could not read it/i)
  })

  it('handles a tool name it does not have', async () => {
    const out = await executeChimmyTool('delete_everything', {}, CTX)
    expect(out).toMatch(/no tool called/i)
  })
})

/*
 * 🛑 THE ROUTE NOW STARTS THE LOOP WITH THE MEMBERSHIP-PROVEN LEAGUE, OFTEN NULL (#932). Naming a
 * league in the question must still work from there: `find_league_by_name` is the one tool that
 * may set the scope, and only to a league `findLeagueByName` found among the signed-in user's own.
 */
describe('find_league_by_name binds scope from a null start', () => {
  const league = { id: 'verified-1', name: 'Beta 1 Zombie League', sport: 'NFL', season: 2026 }

  it('binds the verified league, and the next tool reads it', async () => {
    h.findLeague.mockResolvedValue({ kind: 'match', league })
    const ctx = { leagueId: null as string | null, userId: 'u1' }
    const out = await executeChimmyTool('find_league_by_name', { name: 'zombie' }, ctx)
    expect(out).toContain('Selected "Beta 1 Zombie League"')
    expect(h.findLeague).toHaveBeenCalledWith('u1', 'zombie', null)
    expect(ctx.leagueId).toBe('verified-1')

    await executeChimmyTool('get_league_standings', {}, ctx)
    expect(h.standings).toHaveBeenCalledWith('verified-1', 'u1')
  })

  it('binds nothing when the name does not resolve to exactly one of their leagues', async () => {
    for (const found of [
      { kind: 'none', known: [league] },
      { kind: 'ambiguous', candidates: [league, { ...league, id: 'verified-2', season: 2025 }] },
      { kind: 'legacy', facts: { name: 'KBFL', season: 2024 } },
    ]) {
      h.findLeague.mockResolvedValue(found)
      const ctx = { leagueId: null as string | null, userId: 'u1' }
      await executeChimmyTool('find_league_by_name', { name: 'kbfl' }, ctx)
      expect(ctx.leagueId, found.kind).toBeNull()
    }
    const standings = await executeChimmyTool('get_league_standings', {}, { leagueId: null, userId: 'u1' })
    expect(standings).toMatch(/no league is selected/i)
  })

  it('never looks anything up without a signed-in user', async () => {
    const ctx = { leagueId: null as string | null, userId: null }
    const out = await executeChimmyTool('find_league_by_name', { name: 'zombie' }, ctx)
    expect(out).toMatch(/cannot tell who is signed in/i)
    expect(h.findLeague).not.toHaveBeenCalled()
    expect(ctx.leagueId).toBeNull()
  })
})

describe('injury tool scope', () => {
  it('reads the selected league instead of spending the cross-league scan budget', async () => {
    h.injuries.mockResolvedValue('Selected roster injuries')
    await executeChimmyTool('get_my_injuries', {}, CTX)
    expect(h.injuries).toHaveBeenCalledWith({ userId: 'u1', leagueId: 'l1', sport: null })
  })
  it('keeps an explicit account-wide injury request available', async () => {
    h.injuries.mockResolvedValue('All roster injuries')
    await executeChimmyTool('get_my_injuries', { scope: 'all', sport: 'nfl' }, CTX)
    expect(h.injuries).toHaveBeenCalledWith({ userId: 'u1', leagueId: null, sport: 'NFL' })
  })
  it('uses account-wide context when no league is selected', async () => {
    h.injuries.mockResolvedValue('All roster injuries')
    await executeChimmyTool('get_my_injuries', {}, { userId: 'u1', leagueId: null })
    expect(h.injuries).toHaveBeenCalledWith({ userId: 'u1', leagueId: null, sport: null })
  })
  it('does not broaden the selected scope for an invalid scope or model-supplied league id', async () => {
    h.injuries.mockResolvedValue('Selected roster injuries')
    await executeChimmyTool('get_my_injuries', { scope: 'anything', leagueId: 'foreign' }, CTX)
    expect(h.injuries).toHaveBeenCalledWith({ userId: 'u1', leagueId: 'l1', sport: null })
  })
})

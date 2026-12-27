// @vitest-environment node
/**
 * Every Devy and Campus to Canton setup the wizard offers, against PostgreSQL: its startup drafts have one round per
 * saved roster seat they fill, at creation, after a roster edit, and after the commissioner switches between one draft
 * and two. Then whole drafts, picked by the clock's own auto-pick, end with every roster exactly full and every team's
 * first lineup legal: a C2C draft used to start pros in the college lineup's spots too.
 *
 * The rule is checked against the roster the league SAVED (`<sport>_roster_config`), counted here by hand, so a new
 * template or a new preset cannot move both sides of the comparison together.
 *
 * Nothing is mocked except who is signed in and the outbound notifications: leagues are created by the wizard's own
 * submit, and the roster and draft settings are saved through the routes the screens call, posting what they post.
 *
 * Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_STARTUP_DRAFT_LENGTH_DB === '1'
if (enabled) {
  for (const name of ['DATABASE_URL', 'DIRECT_URL'] as const) {
    const target = new URL(process.env[name] ?? 'http://invalid')
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/createleague') {
      throw new Error(`${name} must point to the disposable local createleague database`)
    }
  }
}

const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string } }))
vi.mock('server-only', () => ({}))
vi.mock('next-auth', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  getServerSession: async () => (session.user ? { user: session.user } : null),
}))
vi.mock('@/lib/meta-capi', async (load) => ({ ...(await load<Record<string, unknown>>()), trackMetaServerEvent: async () => ({ ok: true, skipped: true }) }))
vi.mock('@/lib/draft-notifications', async (load) =>
  Object.fromEntries(Object.keys(await load<Record<string, unknown>>()).map((name) => [name, vi.fn(async () => undefined)])),
)
vi.mock('@/lib/draft-room/postDraftPickChatEvent', () => ({ postDraftPickChatEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({
  dispatchNotification: vi.fn(async (p: { userIds: string[] }) => ({ requested: p.userIds.length, suppressed: 0, delivered: p.userIds.length, failed: 0 })),
}))
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())

type Obj = Record<string, any>
type Slots = Record<string, number>
type Concept = 'devy' | 'c2c'

/** Everything the wizard offers with a pro and a college side. College football Devy, one draft only, is below. */
const TWO_SIDED = [
  { concept: 'devy', sport: 'NFL', collegeSeat: 'DEVY' },
  { concept: 'devy', sport: 'NBA', collegeSeat: 'DEVY' },
  { concept: 'c2c', sport: 'NFL', collegeSeat: 'C2C_BN' },
  { concept: 'c2c', sport: 'NBA', collegeSeat: 'C2C_BN' },
] as const

/** The seats of a saved roster, counted by hand: injured reserve and taxi are never drafted into. */
function seatsOf(slots: Slots) {
  let pro = 0
  let college = 0
  for (const [slot, count] of Object.entries(slots)) {
    if (/^(IR|IL|TAXI)$/.test(slot)) continue
    if (/^(DEVY|CAMPUS|COLLEGE|C2C_.+)$/.test(slot)) college += count
    else pro += count
  }
  return { pro, college }
}
/** The pro lineup's starting spots, counted by hand too. */
const proStarterSpots = (slots: Slots) =>
  Object.entries(slots).reduce((n, [slot, count]) => (/^(BN|IR|IL|TAXI|DEVY|CAMPUS|COLLEGE|C2C_.+)$/.test(slot) ? n : n + count), 0)
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

describe.runIf(enabled)('Devy and C2C startup drafts are as long as the roster they fill', () => {
  let prisma: typeof import('@/lib/prisma').prisma
  let wizard: typeof import('@/components/create-league-v2/CreateLeagueWizard')
  let submitCreateLeagueV2: typeof import('@/lib/create-league-v2/submit').submitCreateLeagueV2
  let defaults: typeof import('@/lib/create-league-v2/state').DEFAULT_V2_STATE
  let order: typeof import('@/lib/draft-room/currentDraftSession').CURRENT_DRAFT_SESSION_ORDER
  let draftSettings: typeof import('@/app/api/leagues/[leagueId]/draft/settings/route')
  let rosterSettings: typeof import('@/app/api/commissioner/leagues/[leagueId]/roster-settings/route')
  const tag = randomUUID().slice(0, 8)

  beforeAll(async () => {
    ;({ prisma } = await import('@/lib/prisma'))
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    ;({ submitCreateLeagueV2 } = await import('@/lib/create-league-v2/submit'))
    ;({ DEFAULT_V2_STATE: defaults } = await import('@/lib/create-league-v2/state'))
    ;({ CURRENT_DRAFT_SESSION_ORDER: order } = await import('@/lib/draft-room/currentDraftSession'))
    draftSettings = await import('@/app/api/leagues/[leagueId]/draft/settings/route')
    rosterSettings = await import('@/app/api/commissioner/leagues/[leagueId]/roster-settings/route')
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Startup draft length' }, update: {} })
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
      if (path !== '/api/leagues') throw new Error(`unexpected request in test: ${path}`)
      return postCreateLeague(new Request('http://127.0.0.1/api/leagues', init))
    })
  }, 1_200_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
  })

  async function createLeague(concept: Concept, sport: string, opts: { merged?: boolean; draftType?: string; teamCount?: number } = {}) {
    const key = randomUUID().slice(0, 8)
    const user = await prisma.appUser.create({ data: { email: `len-${key}@createleague.invalid`, username: `len-${key}` } })
    session.user = { id: user.id, email: user.email! }
    let state = { ...defaults, ...wizard.nextStateForSport(defaults, sport as never) }
    state = { ...state, ...wizard.nextStateForLeagueType(state, concept as never), leagueTypeTouched: true, name: `${sport} ${concept} ${key}`, nameTouched: true, draftScheduleLater: true }
    if (opts.draftType) state = { ...state, draftType: opts.draftType as never }
    if (opts.teamCount) state = { ...state, teamCount: opts.teamCount }
    if (opts.merged) state = { ...state, dynasty: { ...state.dynasty, mergedCollegeDraft: true } }
    const created = await submitCreateLeagueV2(state)
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true })
    return (created as { leagueId: string }).leagueId
  }

  async function read(leagueId: string) {
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    const settings = league.settings as Obj
    const slots = settings[`${String(league.sport).toLowerCase()}_roster_config`].slots as Slots
    const draft = await prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: order })
    const [row, devy, c2c] = await Promise.all([
      prisma.leagueSettings.findUnique({ where: { leagueId } }),
      prisma.devyLeagueConfig.findUnique({ where: { leagueId } }),
      prisma.c2CLeagueConfig.findUnique({ where: { leagueId } }),
    ])
    const isC2C = String(league.leagueType).toLowerCase() === 'c2c'
    // Only the league's own list: a Draft tab save also stores the other format's, switched off and empty.
    const list = isC2C ? (draft.c2cConfig as Obj | null)?.collegeRounds : (draft.devyConfig as Obj | null)?.devyRounds
    return {
      league, settings, slots, draft, plan: settings.startupCollegeDraft as Obj | undefined,
      list: (list ?? null) as number[] | null,
      settingsRounds: row?.rounds ?? null,
      collegeLimit: isC2C ? c2c?.collegeRosterSize : devy?.devySlotCount,
    }
  }

  /** The whole rule, in one place. */
  async function expectDraftFillsRoster(leagueId: string, mode: 'separate' | 'merged', when: string) {
    const now = await read(leagueId)
    const seats = seatsOf(now.slots)
    const rounds = mode === 'merged' ? seats.pro + seats.college : seats.pro
    expect({
      rounds: now.draft.rounds, label: now.draft.draftModeLabel, collegeOnlyRounds: now.list,
      mode: now.plan?.mode, collegeRounds: now.plan?.collegeRounds, draftTab: now.settings.draft_rounds, settingsRow: now.settingsRounds, collegeLimit: now.collegeLimit,
    }, when).toEqual({
      rounds, label: mode === 'merged' ? null : 'startup_pro', collegeOnlyRounds: mode === 'merged' ? range(seats.pro + 1, rounds) : [],
      mode, collegeRounds: seats.college, draftTab: rounds, settingsRow: rounds, collegeLimit: seats.college,
    })
    // And Chimmy tells a Devy league's chat the same numbers (lib/devy/devyRuleAnswers.ts).
    if (String(now.league.leagueType).toLowerCase() === 'devy') {
      const { devyRuleAnswer } = await import('@/lib/devy/devyRuleAnswers')
      const format = (await devyRuleAnswer(leagueId, 'draft')) ?? ''
      expect(format, `Chimmy, ${when}`).toMatch(now.draft.draftType === 'auction' ? new RegExp(`Each team buys ${rounds} players`) : new RegExp(`with ${rounds} rounds`))
      const collegeDraft = `College players have their own draft after it, with ${seats.college} rounds.`
      expect(format.includes(collegeDraft), `Chimmy, ${when}: ${format}`).toBe(mode === 'separate')
      expect(await devyRuleAnswer(leagueId, 'devy'), `Chimmy, ${when}`).toContain(`Each team has ${seats.college} devy spots`)
    }
    return { ...now, seats }
  }

  const params = (leagueId: string) => ({ params: Promise.resolve({ leagueId }) })
  async function saveRoster(leagueId: string, slots: Slots) {
    const res = await rosterSettings.PUT(new Request('http://127.0.0.1/x', { method: 'PUT', body: JSON.stringify({ templateKey: 'custom', slots }) }) as never, params(leagueId))
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200)
  }
  /** What the Draft tab posts: every session setting it read, with the change made on it. */
  async function saveDraftTab(leagueId: string, change: Obj, config: Obj = {}) {
    const get = await draftSettings.GET(new NextRequest('http://127.0.0.1/x'), params(leagueId))
    const shown = (await get.json()) as Obj
    const variant = shown.variantSettings?.sessionVariant ?? shown.sessionVariant
    const res = await draftSettings.PATCH(new NextRequest('http://127.0.0.1/x', { method: 'PATCH', body: JSON.stringify({ ...config, sessionVariant: { ...variant, ...change } }) }), params(leagueId))
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200)
  }

  /** The two screens that save these settings, each posting back what it read. */
  const SCREENS = {
    /** League Settings, Draft (components/league-settings/DraftSettingsCommissionerPanel.tsx, `saveSettings`). */
    draftTab: ({ config, ...shown }: Obj): Obj => ({
      draft_type: config.draft_type, snake_or_linear: config.draft_type, pick_order_rules: config.draft_type, timer_seconds: config.timer_seconds,
      autopick_behavior: shown.cpuAutoPickEnabled ? 'queue-first' : 'skip', cpuAutoPick: shown.cpuAutoPickEnabled, autostart: shown.autostartEnabled,
      slowDraftPauseEnabled: shown.slowDraftPauseEnabled, slowDraftPauseFrom: shown.slowDraftPauseFrom ?? '21:00', slowDraftPauseTo: shown.slowDraftPauseTo ?? '09:00',
      timer_rules: config.timer_rules ?? [],
    }),
    /** The all-variants panel (components/app/settings/DraftSettingsPanel.tsx, `handleSave`): the session settings too, a missing round list as `[]`. */
    variantPanel: ({ config, ...shown }: Obj): Obj => {
      const variant = shown.variantSettings.sessionVariant as Obj
      const settings = ['draft_type', 'rounds', 'timer_seconds', 'slow_timer_seconds', 'snake_or_linear', 'third_round_reversal', 'autopick_behavior', 'queue_size_limit', 'pre_draft_ranking_source', 'roster_fill_order', 'position_filter_behavior']
      return {
        ...shown.draftUISettings,
        ...Object.fromEntries(settings.map((key) => [key, config[key]])),
        pick_order_rules: config.pick_order_rules ?? config.snake_or_linear,
        draft_order_mode: shown.draftOrderMode,
        sessionVariant: { ...variant, devyConfig: { enabled: variant.devyConfig.enabled, devyRounds: variant.devyConfig.devyRounds ?? [] }, auctionBudgetPerTeam: variant.auctionBudgetPerTeam ?? 200 },
      }
    },
  }
  /** Open one of them, make a change, save. Returns what it posted. */
  async function saveScreen(leagueId: string, screen: keyof typeof SCREENS, change: Obj = {}, devyConfig?: Obj) {
    const get = await draftSettings.GET(new NextRequest('http://127.0.0.1/x'), params(leagueId))
    const posted: Obj = { ...SCREENS[screen]((await get.json()) as Obj), ...change }
    if (devyConfig) posted.sessionVariant = { ...posted.sessionVariant, devyConfig }
    const res = await draftSettings.PATCH(new NextRequest('http://127.0.0.1/x', { method: 'PATCH', body: JSON.stringify(posted) }), params(leagueId))
    expect(res.status, `${screen}: ${JSON.stringify(await res.clone().json())}`).toBe(200)
    return posted
  }

  describe.each(TWO_SIDED)('$sport $concept', ({ concept, sport, collegeSeat }) => {
    it.each([false, true])('merged=%s: right when created, after roster edits, and after switching both ways', async (merged) => {
      const mode = merged ? 'merged' : 'separate'
      const other = merged ? 'separate' : 'merged'
      const leagueId = await createLeague(concept, sport, { merged })
      const { slots } = await expectDraftFillsRoster(leagueId, mode, 'created')

      // A pro spot, a college seat, and then one of each fewer.
      await saveRoster(leagueId, { ...slots, BN: slots.BN! + 1 })
      await expectDraftFillsRoster(leagueId, mode, 'one more bench spot')
      await saveRoster(leagueId, { ...slots, BN: slots.BN! + 1, [collegeSeat]: slots[collegeSeat]! + 1 })
      await expectDraftFillsRoster(leagueId, mode, 'one more college seat')

      await saveDraftTab(leagueId, { startupDraftMode: other })
      await expectDraftFillsRoster(leagueId, other, 'switched')
      await saveRoster(leagueId, { ...slots, BN: slots.BN! - 1, [collegeSeat]: slots[collegeSeat]! - 1 })
      await expectDraftFillsRoster(leagueId, other, 'fewer of both, after the switch')
      await saveDraftTab(leagueId, { startupDraftMode: mode })
      await expectDraftFillsRoster(leagueId, mode, 'switched back')
      await saveRoster(leagueId, slots)
      await expectDraftFillsRoster(leagueId, mode, 'the original roster again')

      // Any other save of the tab changes nothing about the length.
      await saveDraftTab(leagueId, {}, { timer_seconds: 60 })
      await expectDraftFillsRoster(leagueId, mode, 'a timer change')
    }, 900_000)

    it.each([false, true])('an auction, merged=%s, is sized the same way', async (merged) => {
      const leagueId = await createLeague(concept, sport, { merged, draftType: 'auction' })
      const { draft } = await expectDraftFillsRoster(leagueId, merged ? 'merged' : 'separate', 'created')
      expect(draft.draftType).toBe('auction')
    }, 900_000)

    // League Settings, Draft (components/league-settings/DraftSettingsCommissionerPanel.tsx): the switch posts the mode alone,
    // beside everything else that tab saves, and the lengths it showed before the save are the ones the draft gets.
    it('the Draft tab: its switch gives the draft the length it showed, and the round count is only the spots this draft fills', async () => {
      const leagueId = await createLeague(concept, sport)
      const seats = seatsOf((await read(leagueId)).slots)
      const both = { separate: { rounds: seats.pro, college: seats.college }, merged: { rounds: seats.pro + seats.college, college: seats.college } }
      const shown = async () => (await (await draftSettings.GET(new NextRequest('http://127.0.0.1/x'), params(leagueId))).json()) as Obj
      const expectShown = async (mode: 'separate' | 'merged', when: string) => {
        const now = await shown()
        expect(now.startupDrafts, when).toEqual({ mode, ...both })
        expect({ rounds: now.computedRounds.rounds, spots: now.computedRounds.draftedSpots, saved: now.config.rounds }, when)
          .toEqual({ rounds: both[mode].rounds, spots: both[mode].rounds, saved: both[mode].rounds })
        return now
      }
      const save = async (mode: 'separate' | 'merged') => {
        const { config, ...now } = await shown()
        const body = {
          draft_type: config.draft_type, snake_or_linear: config.draft_type, pick_order_rules: config.draft_type, timer_seconds: config.timer_seconds,
          autopick_behavior: 'queue-first', cpuAutoPick: true, autostart: now.autostartEnabled, slowDraftPauseEnabled: false,
          slowDraftPauseFrom: '21:00', slowDraftPauseTo: '09:00', timer_rules: [], sessionVariant: { startupDraftMode: mode },
        }
        const res = await draftSettings.PATCH(new NextRequest('http://127.0.0.1/x', { method: 'PATCH', body: JSON.stringify(body) }), params(leagueId))
        const answer = (await res.json()) as Obj
        expect(res.status, JSON.stringify(answer)).toBe(200)
        // What the screen reads from the answer: the new length, and that the switch took.
        expect({ rounds: answer.config.rounds, mode: answer.variantSettings.sessionVariant.startupDraftMode }).toEqual({ rounds: both[mode].rounds, mode })
      }

      await expectShown('separate', 'created')
      await save('merged')
      await expectShown('merged', 'merged')
      await expectDraftFillsRoster(leagueId, 'merged', 'merged from the Draft tab')
      await save('separate')
      await expectShown('separate', 'split again')
      await expectDraftFillsRoster(leagueId, 'separate', 'split from the Draft tab')

      // Once the draft has started there is nothing left to choose.
      const { draft } = await read(leagueId)
      await prisma.draftSession.update({ where: { id: draft.id }, data: { status: 'in_progress' } })
      expect((await shown()).startupDrafts, 'started').toBeNull()
    }, 900_000)
  })

  // The size lineups are checked against is the roster layout's; four other places hold a copy (lib/taxi/taxiSlotsSync.ts).
  // A new Devy or C2C league was left with 0 in the one that says whether the league has a taxi squad at all.
  it.each([...TWO_SIDED.map((row) => [row.sport, row.concept] as const), ['NCAAF', 'devy'] as const])('%s %s: one taxi size, whichever screen saves it', async (sport, concept) => {
    const leagueId = await createLeague(concept, sport)
    const sizes = async () => {
      const { league, slots } = await read(leagueId)
      const own = concept === 'devy'
        ? await prisma.devyLeagueConfig.findUniqueOrThrow({ where: { leagueId } })
        : await prisma.c2CLeagueConfig.findUniqueOrThrow({ where: { leagueId } })
      const dynasty = await prisma.dynastyLeagueConfig.findUniqueOrThrow({ where: { leagueId } })
      return { lineups: slots.TAXI ?? 0, league: league.taxiSlots, dynasty: dynasty.taxiSlots, own: own.taxiSize }
    }
    const all = (n: number) => ({ lineups: n, league: n, dynasty: n, own: n })
    const created = await sizes()
    expect(created, 'created').toEqual(all(created.lineups))
    // An NBA C2C roster starts with no taxi spots; its settings used to say 4 and 6. The commissioner can add them.
    expect(created.lineups > 0, 'has a taxi squad').toBe(!(sport === 'NBA' && concept === 'c2c'))
    // The form sends "rookies and second-year players", and the taxi checks read this.
    expect(await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).toMatchObject({ taxiAllowNonRookies: true })

    /** What the league's own settings screen posts. */
    const own = async (taxiSize: number) => {
      const { PUT } = await import('@/app/api/leagues/[leagueId]/devy/config/route')
      const { PATCH } = await import('@/app/api/leagues/[leagueId]/merged-devy-c2c/config/route')
      const [method, save] = concept === 'devy' ? (['PUT', PUT] as const) : (['PATCH', PATCH] as const)
      return save(new NextRequest('http://127.0.0.1/x', { method, body: JSON.stringify({ taxiSize }) }), params(leagueId))
    }
    expect((await own(3)).status).toBe(200)
    expect(await sizes(), 'saved in its own settings').toEqual(all(3))

    await saveRoster(leagueId, { ...(await read(leagueId)).slots, TAXI: 5 })
    expect(await sizes(), 'saved in the roster editor').toEqual(all(5))

    const { executeLeagueSettingsPatch } = await import('@/lib/league/execute-league-settings-patch')
    const window = await executeLeagueSettingsPatch(session.user!.id, { leagueId, taxiSlots: 2 })
    expect(window.status, JSON.stringify(await window.clone().json())).toBe(200)
    expect(await sizes(), 'saved in the settings window').toEqual(all(2))

    // More than the sport allows is refused with a reason, and nothing moves.
    const refused = await own(19)
    expect(refused.status).toBe(400)
    expect(((await refused.json()) as Obj).error).toMatch(/exceeds maximum/)
    expect(await sizes(), 'refused').toEqual(all(2))
  }, 900_000)

  it('college football Devy: its one draft fills the active roster, and the DEVY seats wait for the yearly devy draft', async () => {
    const leagueId = await createLeague('devy', 'NCAAF')
    const check = async (when: string) => {
      const now = await read(leagueId)
      expect({ rounds: now.draft.rounds, draftTab: now.settings.draft_rounds, plan: now.plan, list: now.list }, when)
        .toEqual({ rounds: seatsOf(now.slots).pro, draftTab: seatsOf(now.slots).pro, plan: undefined, list: null })
      return now
    }
    const { slots } = await check('created')
    expect(slots.DEVY).toBeGreaterThan(0)
    await saveRoster(leagueId, { ...slots, BN: slots.BN! + 1 })
    await check('one more bench spot')
    await saveRoster(leagueId, { ...slots, DEVY: slots.DEVY! + 1 })
    await check('a devy seat changes no round of this draft')
  }, 900_000)

  it('college football Devy: every save of the draft settings works, and none gives its draft an empty round list', async () => {
    const leagueId = await createLeague('devy', 'NCAAF')
    const saved = async (when: string, timerSeconds: number, enabledWith: Obj = {}) => {
      const { draft } = await read(leagueId)
      const { devyRounds, enabled } = draft.devyConfig as Obj
      // No `devyRounds` takes any player in any round; `devyRounds: []` makes every round pro-only.
      expect({ timer: draft.timerSeconds, enabled, devyRounds }, when).toEqual({ timer: timerSeconds, enabled: true, devyRounds: undefined, ...enabledWith })
    }

    await saveScreen(leagueId, 'draftTab', { timer_seconds: 60 })
    await saved('the Draft tab', 60)
    const posted = await saveScreen(leagueId, 'variantPanel', { timer_seconds: 120 })
    expect(posted.sessionVariant.devyConfig, 'what the panel posts').toEqual({ enabled: true, devyRounds: [] })
    await saved('the panel that posts the round list back', 120)

    // A commissioner who names a devy round there and then clears it gets any player in any round again.
    await saveScreen(leagueId, 'variantPanel', {}, { enabled: true, devyRounds: [3] })
    await saved('a round named', 120, { devyRounds: [3] })
    await saveScreen(leagueId, 'variantPanel', {}, { enabled: true, devyRounds: [] })
    await saved('the round cleared', 120)

    // Its devy switch, off with a round still named, and on again.
    await saveScreen(leagueId, 'variantPanel', {}, { enabled: false, devyRounds: [3] })
    await saved('switched off', 120, { enabled: false })
    await saveScreen(leagueId, 'draftTab', { timer_seconds: 90 })
    await saved('the Draft tab while it is off', 90, { enabled: false })
    await saveScreen(leagueId, 'variantPanel', {}, { enabled: true, devyRounds: [] })
    await saved('switched on again', 90)

    // The draft room has the same switch, and stores an empty list with it when it is turned off.
    const room = await import('@/app/api/leagues/[leagueId]/draft/devy/config/route')
    const off = await room.PATCH(new NextRequest('http://127.0.0.1/x', { method: 'PATCH', body: JSON.stringify({ enabled: false, devyRounds: [] }) }), params(leagueId))
    expect(off.status).toBe(200)
    await saveScreen(leagueId, 'draftTab', { timer_seconds: 60 })
    await saveScreen(leagueId, 'variantPanel', {}, { enabled: true, devyRounds: [] })
    await saved('after the draft room switched it off', 60)
  }, 900_000)

  // ── Whole drafts ──────────────────────────────────────────────────────────────────────────────────────

  /** The fewest the wizard offers. */
  const TEAMS = 8
  const PRO = { QB: 40, RB: 80, WR: 100, TE: 40 } as const
  const COLLEGE = { QB: 40, RB: 60, WR: 80, TE: 30 } as const
  const proId = (position: string, i: number) => `len-${tag}-${position.toLowerCase()}-${i}`

  /**
   * The board keeps a sport's player list for five minutes. A list read before these players were added, by an earlier
   * case or test file, would leave them off it.
   */
  const forgetStoredPlayerLists = () => prisma.sportsDataCache.deleteMany({ where: { cacheKey: { startsWith: 'api:' } } })

  /**
   * NFL players, and college football players the way the import job stores them. No ADP on purpose: the board then lists
   * every quarterback first, so only the auto-pick's starter guard gives a team its other starters.
   */
  async function seedFootballPlayers() {
    const pros = Object.entries(PRO).flatMap(([position, count]) => Array.from({ length: count }, (_, i) => ({ id: proId(position, i), name: `Pro ${tag} ${position} ${i}`, position })))
    const later = new Date('2030-01-01T00:00:00Z')
    await prisma.devyPlayer.deleteMany({ where: { sport: 'NCAAF' } })
    await prisma.sportsPlayer.createMany({ data: pros.map((p) => ({ id: p.id, sport: 'NFL', externalId: p.id, sleeperId: p.id, name: p.name, position: p.position, team: 'KC', source: 'simulation', status: 'ACTIVE', fetchedAt: new Date(), expiresAt: later })) as never })
    await forgetStoredPlayerLists()
    await prisma.devyPlayer.createMany({
      data: Object.entries(COLLEGE).flatMap(([position, count]) => Array.from({ length: count }, (_, i) => {
        const name = `College ${tag} ${position} ${i}`
        return { name, normalizedName: name.toLowerCase(), position, school: 'Alabama', sport: 'NCAAF', devyValue: 500 - i }
      })),
    })
  }

  /** NBA players, and college basketball players through the import job's own writers: ESPN rosters, read into the pool. */
  async function seedBasketballPlayers() {
    const { currentNcaabSeasonYear, makeEspnNcaabRosterSnapshot, storeEspnNcaabRosterSnapshot } = await import('@/lib/espn/ncaabRosterSnapshot')
    const { materializeNcaabRosterPool } = await import('@/lib/devy/ncaabRosterPool')
    // Another test's prospects would be drafted here as players of neither side.
    await prisma.devyRights.deleteMany({ where: { league: { sport: 'NBA' } } })
    await prisma.devyPlayer.deleteMany({ where: { sport: 'NCAAB' } })
    await prisma.sportsDataCache.deleteMany({ where: { OR: ['espn:ncaab:roster:', 'cbbd:', 'devy:ncaab:', 'espn:pro:'].map((key) => ({ cacheKey: { startsWith: key } })) } })

    const later = new Date('2030-01-01T00:00:00Z')
    const pros = ['PG', 'SG', 'SF', 'PF', 'C'].flatMap((position) => Array.from({ length: 40 }, (_, i) => ({ id: proId(`nba-${position}`, i), name: `Pro ${tag} ${position} ${i}`, position })))
    await prisma.sportsPlayer.createMany({ data: pros.map((p) => ({ id: p.id, sport: 'NBA', externalId: p.id, name: p.name, position: p.position, team: 'BOS', source: 'simulation', status: 'ACTIVE', fetchedAt: new Date(), expiresAt: later })) as never })
    await forgetStoredPlayerLists()

    const now = new Date()
    const firstId = Number(BigInt(`0x${randomUUID().replaceAll('-', '').slice(0, 9)}`))
    const SCHOOLS = 16
    const PER_SCHOOL = 15
    for (let s = 0; s < SCHOOLS; s++) {
      const snapshot = makeEspnNcaabRosterSnapshot({
        seasonYear: currentNcaabSeasonYear(now), teamId: String(firstId + 9000 + s), school: `School ${tag} ${s}`, now,
        athletes: Array.from({ length: PER_SCHOOL }, (_, i) => ({
          id: String(firstId + s * 100 + i), fullName: `College ${tag} ${s}-${i}`, jersey: String(i), position: ['G', 'F', 'C'][i % 3]!, classYear: (i % 4) + 1, headshotUrl: null,
        })),
      })
      expect(snapshot, `school ${s}`).not.toBeNull()
      await storeEspnNcaabRosterSnapshot(prisma, snapshot!)
    }
    // The import adds at most 100 players a run and carries on from there the next time, so run it until all are in.
    let created = 0
    for (let run = 0; run < 5 && created < SCHOOLS * PER_SCHOOL; run++) {
      created += (await materializeNcaabRosterPool(prisma, { now, deadlineAt: Date.now() + 60_000 })).created
    }
    expect(created).toBe(SCHOOLS * PER_SCHOOL)
  }

  /** Every pick by the clock's own auto-pick. A refused pick stops the draft, as it would in the room. */
  async function autoDraft(leagueId: string) {
    const { startDraftSession, buildSessionSnapshot } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { submitBestAvailableAutopickForExpiredTimer } = await import('@/lib/live-draft-engine/autopickBestAvailableSubmit')
    const draft = await prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: order })
    const started = await startDraftSession(leagueId)
    expect(started.ok, JSON.stringify(started)).toBe(true)
    for (let overall = 1; overall <= draft.rounds * draft.teamCount; overall++) {
      const current = (await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))?.currentPick
      expect(current?.overall, 'the pick on the clock').toBe(overall)
      const auto = await submitBestAvailableAutopickForExpiredTimer(leagueId, current!.rosterId, overall)
      expect(auto.ok, JSON.stringify({ overall, round: current!.round, auto })).toBe(true)
    }
    const done = await prisma.draftSession.findUniqueOrThrow({ where: { id: draft.id }, include: { picks: { orderBy: { overall: 'asc' } } } })
    expect(done.status).toBe('completed')
    return done
  }

  const isCollege = (playerName: string) => playerName.startsWith(`College ${tag} `)

  /** Every team has a full pro side and a full college side, and nobody holds a player on the wrong one. */
  async function expectFullRosters(leagueId: string, concept: Concept, seats: { pro: number; college: number }, sport: 'NFL' | 'NBA' = 'NFL') {
    const collegeTag = concept === 'devy' ? 'devy_pick' : 'c2c_college'
    const picks = await prisma.draftPick.findMany({ where: { session: { leagueId } } })
    expect(picks.filter((p) => isCollege(p.playerName) !== (p.assetType === collegeTag)).map((p) => [p.playerName, p.assetType]), 'picks filed on the wrong side').toEqual([])
    const teams = await prisma.roster.findMany({ where: { leagueId }, select: { id: true } })
    expect(teams).toHaveLength(TEAMS)
    for (const { id } of teams) {
      const own = picks.filter((p) => p.rosterId === id)
      expect({ pro: own.filter((p) => !isCollege(p.playerName)).length, college: own.filter((p) => isCollege(p.playerName)).length }, id).toEqual(seats)
    }
    // College players are held as rights, whoever picked them; the season roster holds the pros.
    const rights = await prisma.devyRights.groupBy({ by: ['rosterId', 'state'], where: { leagueId }, _count: true })
    expect(rights.map((r) => [r.state, r._count]), 'college rights per team')
      .toEqual(Array(TEAMS).fill([concept === 'devy' ? 'NCAA_DEVY_ACTIVE' : 'COLLEGE_ACTIVE', seats.college]))
    const { validateRedraftLineup } = await import('@/lib/redraft/lineupValidation')
    const { resolveRedraftRosterConfig } = await import('@/lib/redraft/rosterConfigResolver')
    const { settings, slots: saved } = await read(leagueId)
    const rosters = await prisma.redraftRoster.findMany({ where: { leagueId }, include: { players: { where: { droppedAt: null } } } })
    expect(rosters).toHaveLength(TEAMS)
    for (const roster of rosters) {
      expect(roster.players.length, 'season roster').toBe(seats.pro)
      // Auto-pick left nobody without a quarterback (or a center): each side is guarded by its own rounds.
      const needed = sport === 'NFL' ? 'QB' : 'C'
      expect(roster.players.some((p) => p.position === needed), `a pro ${needed}`).toBe(true)
      // Every pro spot has a starter, and nobody starts anywhere else: in C2C, not in the college lineup's spots either.
      const config = resolveRedraftRosterConfig(sport, settings)
      const starters = roster.players.filter((p) => p.slotType.toLowerCase() !== 'bench')
      expect(starters.length, `starters of ${roster.id}`).toBe(proStarterSpots(saved))
      const checked = validateRedraftLineup({ sport, week: 1, players: roster.players as never, rosterConfig: config })
      expect(checked.issues.filter((i) => i.severity === 'error'), `lineup of ${roster.id}`).toEqual([])
      expect(checked.issues.filter((i) => /^(C2C_|CAMPUS)/.test(i.slotType ?? '')), 'nothing asked of the college spots').toEqual([])
    }
  }

  describe('basketball Campus to Canton drafts picked by the clock, start to finish', () => {
    beforeAll(seedBasketballPlayers, 900_000)

    it.each([true, false])('merged=%s: every roster ends exactly full, with a legal first lineup', async (merged) => {
      const leagueId = await createLeague('c2c', 'NBA', { merged, teamCount: TEAMS })
      const { seats } = await expectDraftFillsRoster(leagueId, merged ? 'merged' : 'separate', 'created')
      await autoDraft(leagueId)
      if (!merged) await autoDraft(leagueId)
      await expectFullRosters(leagueId, 'c2c', seats, 'NBA')
    }, 1_800_000)
  })

  describe('football drafts picked by the clock, start to finish', () => {
    beforeAll(seedFootballPlayers, 900_000)

    it.each([
      ['devy', true], ['devy', false], ['c2c', true], ['c2c', false],
    ] as const)('%s, merged=%s: every roster ends exactly full', async (concept, merged) => {
      const leagueId = await createLeague(concept, 'NFL', { merged, teamCount: TEAMS })
      const { seats } = await expectDraftFillsRoster(leagueId, merged ? 'merged' : 'separate', 'created')
      const first = await autoDraft(leagueId)
      for (const p of first.picks) expect(isCollege(p.playerName), `round ${p.round}: ${p.playerName}`).toBe(merged && p.round > seats.pro)
      if (!merged) {
        const college = await prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: order })
        expect(college).toMatchObject({ draftModeLabel: 'college', status: 'pre_draft', rounds: seats.college })
        const second = await autoDraft(leagueId)
        expect(second.picks.every((p) => isCollege(p.playerName))).toBe(true)
      }
      await expectFullRosters(leagueId, concept, seats)
    }, 1_800_000)

    it('a round takes only its own side, from a manager too, and college football Devy takes a known college player', async () => {
      const { startDraftSession, buildSessionSnapshot } = await import('@/lib/live-draft-engine/DraftSessionService')
      const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
      const pick = async (leagueId: string, playerName: string, position: string) => {
        const current = (await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))!.currentPick!
        return submitPick({ leagueId, rosterId: current.rosterId, playerName, position, team: null, source: 'user', madeByUserId: session.user!.id, expectedOverall: current.overall })
      }
      const merged = await createLeague('devy', 'NFL', { merged: true, teamCount: TEAMS })
      expect((await startDraftSession(merged)).ok).toBe(true)
      expect(await pick(merged, `College ${tag} WR 0`, 'WR'), 'a college player in a pro round').toMatchObject({ success: false })
      expect(await pick(merged, `Pro ${tag} WR 0`, 'WR')).toMatchObject({ success: true })

      const ncaaf = await createLeague('devy', 'NCAAF', { teamCount: TEAMS })
      // After both settings screens have saved: an empty round list would refuse him.
      await saveScreen(ncaaf, 'draftTab', { timer_seconds: 60 })
      await saveScreen(ncaaf, 'variantPanel')
      expect((await read(ncaaf)).list, 'still no round list').toBeNull()
      expect((await startDraftSession(ncaaf)).ok).toBe(true)
      expect(await pick(ncaaf, `College ${tag} WR 0`, 'WR'), 'its board lists him').toMatchObject({ success: true })
      expect(await prisma.draftPick.findFirstOrThrow({ where: { session: { leagueId: ncaaf } } })).toMatchObject({ assetType: 'player' })
    }, 600_000)
  })
})

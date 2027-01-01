/** "What runs itself" (lib/commissioner-hub/runsItself.ts): which chores a league is shown, how each is saved, and what is on record. */
import { describe, expect, it } from 'vitest'
import { previewRunsItself } from '@/app/e2e/league-settings-hub/runsItselfFixture'
import { planAutomationPreset } from '@/lib/commissioner-hub/automationPreset'
import { buildRunsItself, doneLines, EMPTY_RECORD, RECOMMENDED_CHORES, type RunsItselfInput, type RunsItselfView } from '@/lib/commissioner-hub/runsItself'
import { RECIPE_KEYS } from '@/lib/core-app/commissioner/recipes'

const NOW = new Date('2026-12-30T17:00:00Z')
const OFF = Object.fromEntries(RECIPE_KEYS.map((k) => [k, false])) as RunsItselfInput['messages']['recipes']

function input(over: Partial<RunsItselfInput> = {}): RunsItselfInput {
  return {
    leagueId: 'L1', now: NOW, host: null, format: null, hasWaivers: true, hasPlayoffs: true, hasTrades: true, commissionerReviewsTrades: true,
    lineupSetsItself: false, rookieOrderConfig: null, autoSubsOn: false,
    facts: {
      leagueId: 'L1', settings: {}, dynasty: false, commissionerPlan: true, autopilotPlan: true, rookieDraftAutoOpen: false,
      liveRookieOrderOn: false, tankingMonitorOn: false, tankingPenaltiesOn: false, holdFlaggedTradesMode: 'off',
    },
    messages: { chimmyOn: true, recipes: OFF, catalog: {}, defaultOn: [], locked: false },
    deadlines: null, storyline: null, record: EMPTY_RECORD,
    ...over,
  }
}
const facts = (over: Partial<NonNullable<RunsItselfInput['facts']>>) => ({ ...input().facts!, ...over })
const keys = (v: RunsItselfView) => v.chores.map((c) => c.key)
const chore = (v: RunsItselfView, key: string) => v.chores.find((c) => c.key === key)!
const all = (v: RunsItselfView) => v.chores.flatMap((c) => [c.label, c.detail]).concat(v.done.map((d) => d.text))

describe('the chores', () => {
  it('a league AllFantasy runs: what always runs first, with no switch, then the switches', () => {
    const v = buildRunsItself(input())
    expect(keys(v).slice(0, 3)).toEqual(['waivers', 'scoring', 'playoffs'])
    for (const k of ['waivers', 'scoring', 'playoffs']) expect(chore(v, k)).toMatchObject({ state: 'always', save: null })
    expect(chore(v, 'fill_empty_starters')).toMatchObject({ state: 'on', group: 'lineups' })
    expect(keys(v)[keys(v).indexOf('fill_empty_starters') + 1]).toBe('auto_subs')
  })

  it('an imported league: only what AllFantasy does there, and nothing the host does', () => {
    const v = buildRunsItself(input({ host: 'Sleeper', facts: null, autoSubsOn: null, record: { ...EMPTY_RECORD, syncedAt: '2026-12-30T12:00:00Z' } }))
    expect(keys(v)).toEqual(['sync', 'chimmy_speaks_up'])
    expect(chore(v, 'sync').label.en).toBe('Keeps up with Sleeper')
  })

  it('a league that stopped syncing is not said to keep up', () => {
    const v = buildRunsItself(input({ host: 'Fantrax', facts: null, autoSubsOn: null, record: { ...EMPTY_RECORD, syncedAt: '2026-12-15T12:00:00Z' } }))
    expect(keys(v)).not.toContain('sync')
    expect(v.done).toEqual([])
  })

  it.each([
    ['best ball sets its own lineups', { lineupSetsItself: true }, ['fill_empty_starters', 'auto_subs', 'auto_handover', 'eliminated_lineups']],
    ['no playoffs, so nobody is knocked out of them', { hasPlayoffs: false }, ['playoffs', 'eliminated_lineups']],
    ['trades switched off', { hasTrades: false }, ['trade_review_auto_approve', 'hold_flagged_trades']],
    ['trades that need no review', { commissionerReviewsTrades: false }, ['trade_review_auto_approve']],
    ['waivers switched off', { hasWaivers: false }, ['waivers']],
  ] as const)('never shows a switch that cannot do anything: %s', (_name, over, hidden) => {
    const before = keys(buildRunsItself(input()))
    const after = keys(buildRunsItself(input(over)))
    for (const k of hidden) {
      expect(before, `control: ${k}`).toContain(k)
      expect(after, k).not.toContain(k)
    }
  })

  it('each specialty league has the chore its own engine does', () => {
    for (const format of ['guillotine', 'big_brother', 'survivor', 'zombie', 'pirate'] as const) {
      expect(chore(buildRunsItself(input({ format })), format), format).toMatchObject({ state: 'always' })
    }
  })

  it('a switch behind the plan shows no switch to press and be refused, and is not counted as on', () => {
    const v = buildRunsItself(input({ facts: facts({ commissionerPlan: false, autopilotPlan: false }) }))
    const locked = v.chores.filter((c) => c.state === 'needs_plan')
    expect(locked.map((c) => c.key)).toContain('ir_auto_move')
    expect(locked.every((c) => c.save === null && c.options === null)).toBe(true)
    expect(v.on).toBe(v.chores.filter((c) => c.state === 'on' || c.state === 'always').length)
  })

  it('a message that is already on, or on by default, is never behind a plan', () => {
    const catalog = Object.fromEntries(RECIPE_KEYS.map((k) => [k, { label: { en: k, es: k }, detail: { en: k, es: k } }])) as RunsItselfInput['messages']['catalog']
    const v = buildRunsItself(input({ messages: { chimmyOn: false, recipes: { ...OFF, lineupReminder: true }, catalog, defaultOn: ['weeklyRecap'], locked: true } }))
    expect(chore(v, 'lineupReminder').state).toBe('on')
    expect(chore(v, 'weeklyRecap').state).toBe('off')
    expect(chore(v, 'inactivityWarning').state).toBe('needs_plan')
    expect(chore(v, 'chimmy_speaks_up').state).toBe('off')
  })
})

describe('how a switch is saved', () => {
  it('sends the request its own card always sent', () => {
    const v = buildRunsItself(input({ facts: facts({ dynasty: true }), rookieOrderConfig: { lockAt: 'playoffs' } }))
    expect(chore(v, 'fill_empty_starters').save).toEqual({ url: '/api/leagues/L1/fill-empty-starters', method: 'POST', on: { on: true }, off: { on: false } })
    expect(chore(v, 'tanking').save).toMatchObject({ url: '/api/leagues/L1/integrity', method: 'PUT', on: { tankingMonitorEnabled: true } })
    expect(chore(v, 'auto_subs').save).toMatchObject({ on: { enabled: true, expectedEnabled: false }, off: { enabled: false, expectedEnabled: false } })
    // The order's own choices go back with it: a save without them would put them on their defaults.
    expect(chore(v, 'live_rookie_order').save).toMatchObject({ on: { enabled: true, config: { lockAt: 'playoffs' } }, off: { enabled: false, config: { lockAt: 'playoffs' } } })
  })

  it('holding trades keeps the stricter choice when it was already made', () => {
    expect(chore(buildRunsItself(input()), 'hold_flagged_trades').save?.on).toEqual({ holdFlaggedTradesMode: 'severe' })
    expect(chore(buildRunsItself(input({ facts: facts({ holdFlaggedTradesMode: 'all' }) })), 'hold_flagged_trades').save?.on).toEqual({ holdFlaggedTradesMode: 'all' })
  })

  it('one message switch sends every message setting back, so it changes only its own', () => {
    const catalog: RunsItselfInput['messages']['catalog'] = { weeklyRecap: { label: { en: 'Recap', es: 'Resumen' }, detail: { en: 'x', es: 'x' } } }
    const v = buildRunsItself(input({ messages: { chimmyOn: true, recipes: { ...OFF, lineupReminder: true }, catalog, defaultOn: [], locked: false } }))
    const merge = (chore(v, 'weeklyRecap').save?.on as { settingsMerge: { commissionerRecipes: { recipes: Record<string, boolean> } } }).settingsMerge
    expect(merge.commissionerRecipes.recipes).toMatchObject({ weeklyRecap: true, lineupReminder: true })
    expect(chore(v, 'chimmy_speaks_up').save).toMatchObject({ url: '/api/league/settings', off: { leagueId: 'L1', settingsMerge: { chimmySpeaksUp: false } } })
  })

  it('taxi rules have no switch: they would enforce rules nobody has read', () => {
    const v = buildRunsItself(input({ facts: facts({ dynasty: true }) }))
    expect(chore(v, 'taxi_rules').save).toBeNull()
    expect(chore(v, 'taxi_rules').options).toBe('/league/L1?view=settings')
    expect(v.recommended).not.toContain('taxi_rules')
  })
})

describe('the one button', () => {
  it('turns on the same set as the recommended setup, and only what this league has off', () => {
    const f = facts({ dynasty: true, settings: { fill_empty_starters: false, draft_as_me: false } })
    const plan = planAutomationPreset('recommended', f).changes.map((c) => (c.step.key === 'tanking_monitor' ? 'tanking' : c.step.key))
    const v = buildRunsItself(input({ facts: f, rookieOrderConfig: {} }))
    expect([...v.recommended].sort()).toEqual([...plan].sort())
    expect([...RECOMMENDED_CHORES].sort()).toEqual([...plan].sort())
    expect(buildRunsItself(input({ host: 'Sleeper', facts: null, autoSubsOn: null })).recommended).toEqual([])
  })
})

describe('what AllFantasy did', () => {
  const record = {
    ...EMPTY_RECORD,
    waivers: { n: 2, at: '2026-12-29T09:00:00Z' },
    events: { chop: { n: 2, at: '2026-12-28T09:00:00Z' } },
    chopped: ['Ghosts', 'Brigade'],
    posts: { weekly_awards: { n: 1, at: '2026-12-30T09:00:00Z' }, something_new: { n: 4, at: '2026-12-30T10:00:00Z' } },
  }

  it('newest first, counted, with the teams named', () => {
    expect(doneLines({ host: null, now: NOW, record }).map((l) => l.text.en)).toEqual([
      'Posted the weekly awards in league chat.', 'Ran waivers 2 times.', 'Chopped Ghosts and Brigade.',
    ])
    expect(doneLines({ host: null, now: NOW, record }).map((l) => l.text.es)).toEqual([
      'Publicó los premios de la semana en el chat de la liga.', 'Procesó los reclamos 2 veces.', 'Eliminó a Ghosts y Brigade.',
    ])
  })

  it('nothing on record is nothing said', () => {
    expect(doneLines({ host: null, now: NOW, record: EMPTY_RECORD })).toEqual([])
  })
})

describe('the words', () => {
  const views = [
    previewRunsItself({ host: null, dynasty: true }), previewRunsItself({ host: 'Sleeper' }), previewRunsItself({ host: null, plan: false }),
    ...(['guillotine', 'big_brother', 'survivor', 'zombie', 'pirate'] as const).map((format) => previewRunsItself({ host: null, format })),
  ]
  it('every line is in both languages, and never says "AI"', () => {
    const words = views.flatMap(all)
    expect(words.length).toBeGreaterThan(100)
    for (const t of words) {
      expect(t.en.trim(), JSON.stringify(t)).not.toBe('')
      expect(t.es.trim(), JSON.stringify(t)).not.toBe('')
      expect(t.es, t.en).not.toBe(t.en)
      expect(`${t.en} ${t.es}`).not.toMatch(/\bAI\b|\bIA\b/)
      expect(t.es).not.toMatch(/waiver/i)
    }
  })
  it('no chore is listed twice', () => {
    for (const v of views) expect(new Set(keys(v)).size).toBe(keys(v).length)
  })
})

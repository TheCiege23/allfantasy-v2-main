/**
 * A King of the Hill league is a Redraft or Keeper league with a crown on top. Several screens allow-listed the
 * league's variant, did not know `king_of_the_hill`, and so treated the league as an unknown game:
 *
 *   - the League Rules popup showed one vague line and dropped lineups, playoffs, trades and waivers;
 *   - the commissioner's weekly checklist, desk and league health had nothing at all;
 *   - the scoring review was unavailable;
 *   - the sidebar called the league "Redraft" and it wore the plain Redraft crest.
 *
 * Here: each of them treats the league as its base, and names the crown where a league is named.
 */
import { describe, expect, it } from 'vitest'
import { translations } from '@/lib/i18n/translations'
import { leagueRulesCopyEn, leagueRulesCopyEs } from '@/lib/i18n/league-rules-copy'
import { explainLeagueRules } from '@/lib/league-rules-explainer/explain'
import { renderRuleText } from '@/lib/league-rules-explainer/render'
import { isRulesExplainerLeague, resolveRulesConcept, resolveRulesFormat, ruleSnapshotFromLeague, type RulesLeagueRow } from '@/lib/league-rules-explainer/snapshot'
import type { RuleSection } from '@/lib/league-rules-explainer/types'
import { checklistFormat } from '@/lib/commissioner/weeklyChecklistService'
import { supportsScoringReview } from '@/lib/core-app/commissioner/scoringReview'
import { buildLeagueFormatLabel } from '@/lib/leagues/leagueFormatLabel'
import { getLeagueCrestUrl } from '@/lib/league-media/leagueCrest'
import { nativeFormatPatch } from '@/lib/league/nativeFormatPatch'
import { KOTH_CREATE_SPORTS } from '@/lib/king-of-the-hill/creation'
import { KOTH_DEFAULT_RULES, kingOfTheHillRuleLines, type KingOfTheHillRules } from '@/lib/king-of-the-hill/rules'
import { FORMAT_DEMO_META, getFormatDemo } from '@/lib/demo-league/formats/registry'
import { buildSampleBase, sampleWeekPairs } from '@/lib/demo-league/formats/sample'
import { decideCrownWeek, kothPositionGroup } from '@/lib/king-of-the-hill/crown'
import { parseRequestedFormat } from '@/lib/create-league-v2/requestedFormat'
import type { FormatPanel } from '@/lib/demo-league/formats/types'

type Base = 'redraft' | 'keeper'
const kothSettings = (base: Base, edits: Partial<KingOfTheHillRules> = {}) => ({
  scoring_mode: 'points',
  conceptSetup: { kingOfTheHill: { ...KOTH_DEFAULT_RULES, baseFormat: base } },
  conceptRules: { concept: base, aliasTags: ['king_of_the_hill'], extensions: { kingOfTheHill: edits } },
})
const row = (base: Base, edits: Partial<KingOfTheHillRules> = {}, over: Partial<RulesLeagueRow> = {}): RulesLeagueRow => ({
  platform: 'allfantasy', sport: 'NFL', leagueType: base, leagueVariant: 'king_of_the_hill', leagueSize: 12, scoring: 'ppr',
  playoffTeams: 6, playoffStartWeek: 15, tradeDeadlineWeek: 11, tradeReviewHours: 24, waiverType: 'faab', waiverBudget: 100,
  keeperCount: 3, keeperCostSystem: 'round_based',
  settings: kothSettings(base, edits), ...over,
} as RulesLeagueRow)

const t = (lang: 'en' | 'es') => (k: string) => (lang === 'es' ? translations.es[k] ?? translations.en[k] : translations.en[k]) ?? k
const lines = (sections: RuleSection[], id: string, lang: 'en' | 'es' = 'en') =>
  (sections.find((s) => s.id === id)?.lines ?? []).map((l) => renderRuleText(l.text, t(lang), lang))
const all = (sections: RuleSection[], lang: 'en' | 'es') =>
  sections.flatMap((s) => [renderRuleText(s.title, t(lang), lang), ...s.lines.map((l) => renderRuleText(l.text, t(lang), lang))])

describe('the League Rules popup on a King of the Hill league', () => {
  it('🛑 is explained as its Redraft or Keeper base, not as an unknown game', () => {
    expect(resolveRulesFormat(row('redraft'))).toBe('redraft')
    expect(resolveRulesFormat(row('keeper'))).toBe('keeper')
    expect(resolveRulesConcept(row('redraft'))).toBe('king_of_the_hill')
    expect(isRulesExplainerLeague(row('redraft'))).toBe(true)
    // The other specialty games are untouched.
    for (const variant of ['survivor', 'zombie', 'big_brother', 'tournament', 'salary_cap']) {
      expect(resolveRulesFormat({ ...row('redraft'), leagueVariant: variant }), variant).toBe('specialty')
    }
  })

  it('🛑 has every section its base has, plus King of the Hill', () => {
    const redraft = explainLeagueRules(ruleSnapshotFromLeague(row('redraft'))).map((s) => s.id)
    const plain = explainLeagueRules(ruleSnapshotFromLeague({ ...row('redraft'), leagueVariant: null, settings: { scoring_mode: 'points' } })).map((s) => s.id)
    expect(redraft.filter((id) => id !== 'kingOfTheHill')).toEqual(plain)
    expect(redraft).toContain('kingOfTheHill')
    // These are what the popup used to drop.
    for (const id of ['playoffs', 'trades', 'waivers']) expect(redraft, id).toContain(id)

    const keeper = explainLeagueRules(ruleSnapshotFromLeague(row('keeper'))).map((s) => s.id)
    expect(keeper).toContain('keeper')
    expect(keeper).toContain('kingOfTheHill')
    // Straight after the basics, before scoring: it is what makes this league this league.
    expect(redraft.indexOf('kingOfTheHill')).toBe(redraft.indexOf('overview') + 1)
  })

  it('tells the season in the same words as the create screen and League Settings', () => {
    const section = lines(explainLeagueRules(ruleSnapshotFromLeague(row('redraft'))), 'kingOfTheHill')
    const season = kingOfTheHillRuleLines(KOTH_DEFAULT_RULES)
    // Every line the popup shows is one of the season's own lines (the popup leaves out the base and renewal lines).
    for (const line of section) expect(season, line).toContain(line)
    expect(section).toEqual([
      'The highest-scoring team of the league’s first week is the first King of the Hill.',
      'The King scores +10 points every week they hold the crown.',
      'To keep the crown, the King has to win their head-to-head matchup that week.',
      'A King who loses the crown loses their top 3 scorers of that week, one from each position, never two from the same position. They go to waivers, where any manager can bid FAAB on them, the old King included.',
      'That week’s highest scorer becomes the new King. League chat announces the King every week.',
      'The crown carries into the playoffs, but nobody loses players there.',
      'The playoff champion is crowned King of the Hill for the season.',
    ])
  })

  it.each([
    [{ crownMode: 'top_score' as const, crownBonus: 15, dropCount: 1, playoffDrops: true, playoffBonus: false }],
    [{ crownBonus: 0, dropCount: 0 }],
    [{ crownBonus: 1, dropCount: 2 }],
    [{ crownBonus: 7.5, playoffBonus: false }],
  ])('🛑 a commissioner’s rules %j are what members read', (edits) => {
    const rules = { ...KOTH_DEFAULT_RULES, ...edits }
    const section = lines(explainLeagueRules(ruleSnapshotFromLeague(row('redraft', edits))), 'kingOfTheHill')
    const season = kingOfTheHillRuleLines(rules)
    for (const line of section) expect(season, line).toContain(line)
    // And nothing the season says about the crown is missing from the popup.
    const crownLines = season.slice(1, -1)
    for (const line of crownLines) expect(section, line).toContain(line)
  })

  it('🛑 with best ball lineups, says they set themselves instead of explaining a lineup nobody sets', () => {
    for (const base of ['redraft', 'keeper'] as const) {
      const settings = { ...kothSettings(base, { bestBall: true }), best_ball: true }
      const bestBall = ruleSnapshotFromLeague(row(base, {}, { settings }))
      expect(lines(explainLeagueRules(bestBall), 'lineups')).toEqual([
        'Lineups set themselves: after each week your highest scorers fill your starting spots. There is nothing to set and nothing to lock.',
      ])
      // Everything else a King of the Hill league explains is still there, waivers and trades included.
      const ids = explainLeagueRules(bestBall).map((s) => s.id)
      for (const id of ['kingOfTheHill', 'playoffs', 'trades', 'waivers']) expect(ids, id).toContain(id)
      // A stray lineup flag without the rule is not one: scoring still reads the saved lineup, and so does the page.
      const stray = ruleSnapshotFromLeague(row(base, {}, { settings: { ...kothSettings(base), best_ball: true } }))
      expect(lines(explainLeagueRules(stray), 'lineups').join(' ')).not.toContain('set themselves')
    }
  })

  it('reads cleanly in English and Spanish, with every key translated', () => {
    for (const edits of [{}, { crownMode: 'top_score' as const, crownBonus: 1, dropCount: 1, playoffDrops: true, playoffBonus: false }, { crownBonus: 0, dropCount: 0 }]) {
      const sections = explainLeagueRules(ruleSnapshotFromLeague(row('keeper', edits)))
      for (const lang of ['en', 'es'] as const) {
        for (const line of all(sections, lang)) {
          expect(line, line).not.toMatch(/leagueRules\./)
          expect(line, line).not.toMatch(/\{\{|\}\}|undefined|null|NaN|\[object/)
          if (lang === 'es') expect(line.toLowerCase(), line).not.toContain('waiver')
        }
      }
    }
    const kothKeys = Object.keys(leagueRulesCopyEn).filter((k) => k.startsWith('leagueRules.koth.') || k === 'leagueRules.section.kingOfTheHill')
    expect(kothKeys.length).toBeGreaterThanOrEqual(16)
    for (const key of kothKeys) expect(leagueRulesCopyEs[key], key).toBeTruthy()
    // Spanish is its own text, not the English copied across.
    expect(leagueRulesCopyEs['leagueRules.koth.first']).not.toBe(leagueRulesCopyEn['leagueRules.koth.first'])
  })

  it('a league that is not King of the Hill has no such section', () => {
    const plain = explainLeagueRules(ruleSnapshotFromLeague({ ...row('redraft'), leagueVariant: null, settings: { scoring_mode: 'points' } }))
    expect(plain.map((s) => s.id)).not.toContain('kingOfTheHill')
    expect(ruleSnapshotFromLeague({ ...row('redraft'), leagueVariant: null, settings: {} }).kingOfTheHill ?? null).toBeNull()
  })
})

describe('the commissioner’s weekly checklist, desk and league health', () => {
  const league = (base: Base, over: Record<string, unknown> = {}) => ({
    platform: 'allfantasy', leagueType: base, leagueVariant: 'king_of_the_hill', isDynasty: false, bestBallMode: false, guillotineMode: false,
    settings: kothSettings(base), ...over,
  })

  it('🛑 a King of the Hill league gets its base’s checklist (it had none)', () => {
    expect(checklistFormat(league('redraft'))).toBe('redraft')
    expect(checklistFormat(league('keeper'))).toBe('keeper')
  })

  it('formats that play a different week still get none', () => {
    for (const variant of ['survivor', 'zombie', 'big_brother', 'salary_cap', 'tournament']) {
      expect(checklistFormat(league('redraft', { leagueVariant: variant })), variant).toBeNull()
    }
    expect(checklistFormat(league('redraft', { leagueVariant: null }))).toBe('redraft')
  })
})

describe('the scoring review', () => {
  const league = { sport: 'NFL', season: 2026, settings: kothSettings('redraft'), leagueType: 'redraft', platform: 'allfantasy', leagueVariant: 'king_of_the_hill' }

  it('is available on an NFL King of the Hill Redraft league, as on plain Redraft', () => {
    expect(supportsScoringReview(league)).toBe(true)
    expect(supportsScoringReview({ ...league, leagueVariant: null })).toBe(true)
    expect(supportsScoringReview({ ...league, leagueVariant: 'survivor' })).toBe(false)
  })
})

describe('how the league is named and drawn', () => {
  it('the sidebar calls it King of the Hill, on either base', () => {
    expect(buildLeagueFormatLabel({ leagueVariant: 'king_of_the_hill', teamCount: 12, season: 2026, scoring: 'ppr' })).toContain('12-Team King of the Hill')
    expect(buildLeagueFormatLabel({ leagueVariant: 'king_of_the_hill', format: 'keeper', teamCount: 10 })).toContain('10-Team King of the Hill')
    expect(buildLeagueFormatLabel({ leagueVariant: null, format: 'keeper', teamCount: 10 })).toContain('10-Team Keeper')
    expect(buildLeagueFormatLabel({ leagueVariant: null, teamCount: 10 })).toContain('10-Team Redraft')
  })

  it.each(KOTH_CREATE_SPORTS)('🛑 a %s league wears the King of the Hill crest, not the plain Redraft or Keeper one', (sport) => {
    const key = sport === 'NCAAF' ? 'ncaaf' : sport.toLowerCase()
    for (const base of ['redraft', 'keeper'] as const) {
      const url = getLeagueCrestUrl(base, sport, kothSettings(base))
      expect(url, base).toMatch(/\/crests\/leagues\/[a-z]+\/king_of_the_hill\.webp$/)
      expect(url!.includes(`/${key}/`) || url!.includes('/crests/leagues/')).toBe(true)
    }
  })

  it('keeps the crest when the league is re-confirmed as its base, and loses it on a real change of format', () => {
    const stored = { leagueType: 'redraft', leagueVariant: 'king_of_the_hill' }
    const kept = nativeFormatPatch('redraft', { ...kothSettings('redraft'), leagueTypeConfirmation: { type: 'redraft' } }, stored)
    expect(getLeagueCrestUrl('redraft', 'NFL', kept.settings)).toBe('/crests/leagues/nfl/king_of_the_hill.webp')
    const changed = nativeFormatPatch('dynasty', kothSettings('redraft'), stored)
    expect(getLeagueCrestUrl('dynasty', 'NFL', changed.settings)).toBe('/crests/leagues/nfl/dynasty.webp')
  })

  it('every other league’s crest is unchanged', () => {
    expect(getLeagueCrestUrl('redraft', 'NFL', {})).toBe('/crests/leagues/nfl/redraft.webp')
    expect(getLeagueCrestUrl('keeper', 'NBA', { conceptRules: { aliasTags: ['idp'] } })).toBe('/crests/leagues/nba/keeper.webp')
    expect(getLeagueCrestUrl('redraft', 'NFL', null)).toBe('/crests/leagues/nfl/redraft.webp')
  })
})

describe('the public example league at /demo/formats/king-of-the-hill', () => {
  const demo = getFormatDemo('king-of-the-hill')!
  const panel = <K extends FormatPanel['kind']>(kind: K, title: RegExp) =>
    demo.panels.find((p): p is Extract<FormatPanel, { kind: K }> => p.kind === kind && title.test(p.title))!
  const nameOf = (slot: number | undefined) => demo.view.teams.find((t) => t.slot === slot)?.teamName ?? ''

  it('exists, and its Create button opens the wizard on King of the Hill', () => {
    const meta = FORMAT_DEMO_META.find((f) => f.id === 'king-of-the-hill')!
    expect(meta).toMatchObject({ wizardType: 'king_of_the_hill', title: 'King of the Hill' })
    expect(parseRequestedFormat(meta.wizardType)).toBe('king_of_the_hill')
  })

  it('🛑 states the rules a new league really plays, in the product’s own sentences', () => {
    const season = kingOfTheHillRuleLines(KOTH_DEFAULT_RULES)
    expect(demo.rules.length).toBeGreaterThanOrEqual(5)
    for (const line of demo.rules) expect(season, line).toContain(line)
    expect(demo.rules.join(' ')).toMatch(/\+10 points/)
    expect(demo.rules.join(' ')).toMatch(/top 3 scorers/)
    const playoffs = panel('callout', /playoffs/i)
    expect(playoffs.body).toBe(`${season[6]} ${season[7]}`)
  })

  it('🛑 its crown history is what the real engine decides from the scores on the page', () => {
    // Replayed here from the same sample, independently of the registry's own loop.
    const base = buildSampleBase({ seed: 'king-of-the-hill-2026' })
    const keys = base.teams.map((t) => t.key)
    const slot = new Map(base.teams.map((t) => [t.key, t.slot]))
    const history = panel('timeline', /Crown history/)
    expect(history.entries).toHaveLength(9)
    let king: string | null = null
    const points = new Map(keys.map((k) => [k, 0]))
    const wins = new Map(keys.map((k) => [k, 0]))
    let moves = 0
    for (let week = 1; week <= 9; week++) {
      const score = (k: string) => base.weekly.get(k)![week - 1]!
      const opponent = new Map<string, string>()
      for (const [a, b] of sampleWeekPairs(keys, week)) { opponent.set(a, b); opponent.set(b, a) }
      const teams = keys.map((k) => ({ rosterId: k, score: score(k), opponentRosterId: opponent.get(k)!, opponentScore: score(opponent.get(k)!), seasonPoints: points.get(k), wins: wins.get(k) }))
      const decision = decideCrownWeek({ mode: 'matchup', king, teams })
      const entry = history.entries[week - 1]!
      expect(entry.when).toBe(`Week ${week}`)
      expect(entry.item.slot, `week ${week}`).toBe(slot.get(decision.kingAfter!))
      expect(entry.item.badge, `week ${week}`).toBe(decision.outcome === 'first_crown' ? 'Crowned' : decision.outcome === 'dethroned' ? 'Crown moves' : 'Defended')
      if (week === 1) {
        // Week 1's King is the week's highest scorer.
        const best = Math.max(...keys.map(score))
        expect(score(decision.kingAfter!)).toBe(best)
        expect(entry.item.label).toContain(String(best))
      }
      if (decision.outcome === 'dethroned') {
        moves += 1
        // The old King lost their matchup, and the new King is that week's top scorer among the rest.
        expect(score(king!)).toBeLessThan(score(opponent.get(king!)!))
        expect(score(decision.kingAfter!)).toBe(Math.max(...keys.filter((k) => k !== king).map(score)))
      }
      king = decision.kingAfter
      for (const t of teams) { points.set(t.rosterId, points.get(t.rosterId)! + t.score); if (t.score > t.opponentScore) wins.set(t.rosterId, wins.get(t.rosterId)! + 1) }
    }
    // The example has to show the crown changing hands, or it shows none of the format.
    expect(moves).toBeGreaterThanOrEqual(2)
    const now = panel('list', /^The crown after week 9/)
    expect(now.items[0]).toMatchObject({ slot: slot.get(king!), badge: 'King' })
    expect(now.items[0]!.detail).toContain('+10 in week 10')
  })

  it('🛑 the fallen King gives up three players, one from each position', () => {
    const cost = panel('list', /What losing the crown cost/)
    expect(cost.items).toHaveLength(3)
    const positions = cost.items.map((i) => kothPositionGroup('NFL', /\(([A-Z/]+)\)$/.exec(i.label)![1]!))
    expect(new Set(positions).size).toBe(3)
    for (const item of cost.items) expect(item.badge).toBe('To waivers')
    // Best first.
    const pts = cost.items.map((i) => Number(/^([\d.]+) points/.exec(i.detail!)![1]))
    expect([...pts].sort((a, b) => b - a)).toEqual(pts)
    expect(nameOf(undefined)).toBe('')
    expect(panel('callout', /Anyone can bid/).body).toMatch(/FAAB.*old King included/)
  })

  it('is the same example on every build', () => {
    const again = buildSampleBase({ seed: 'king-of-the-hill-2026' })
    expect(JSON.stringify(again.view)).toBe(JSON.stringify(demo.view))
  })
})

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { commissionerNote, hasSpanishCategory, hasSpanishField, hasSpanishValue, type CommissionerChange } from '@/lib/commissioner/commissionerNote'
import { leaguePostText } from '@/lib/league-chat/leaguePostText'
import { C2C_LEGACY_FIELDS, DEVY_LEGACY_FIELDS, LEGACY_CHAT_LABELS } from '@/lib/legacy-specialty-settings/legacySettingsSpec'
import { MLB_ROSTER_SLOTS, MLB_ROSTER_TEMPLATES } from '@/lib/mlb-roster/MlbRosterTemplates'
import { NBA_ROSTER_SLOTS, NBA_ROSTER_TEMPLATES } from '@/lib/nba-roster/NbaRosterTemplates'
import { NCAAB_ROSTER_SLOTS, NCAAB_ROSTER_TEMPLATES } from '@/lib/ncaab-roster/NcaabRosterTemplates'
import { NCAAF_ROSTER_SLOTS, NCAAF_ROSTER_TEMPLATES } from '@/lib/ncaaf-roster/NcaafRosterTemplates'
import { NFL_ROSTER_SLOTS, NFL_ROSTER_TEMPLATES } from '@/lib/nfl-roster/NflRosterTemplates'
import { NHL_ROSTER_SLOTS, NHL_ROSTER_TEMPLATES } from '@/lib/nhl-roster/NhlRosterTemplates'
import { SOCCER_ROSTER_SLOTS, SOCCER_ROSTER_TEMPLATES } from '@/lib/soccer-roster/SoccerRosterTemplates'
import { LIVE_ORDER_LABELS, LOTTERY_FORMAT_LABELS, LOTTERY_RANKING_LABELS, LOTTERY_SETTINGS_CATEGORY } from '@/lib/rookie-order/rookieLotteryPosts'
import { SPECIAL_ROOKIE_ORDER_LABELS } from '@/lib/rookie-order/specialRookieOrder'

const row = (category: string, changes: CommissionerChange[]) => ({ isSystemMessage: true, category, changes })
const read = (category: string, ...changes: [string, string, string][]) => {
  const list = changes.map(([field, oldValue, newValue]) => ({ field, oldValue, newValue }))
  return leaguePostText(commissionerNote(category, list), row(category, list), 'es').split('\n').slice(1)
}

describe('the Commissioner Update note', () => {
  it('keeps the English the league already reads, and reads in Spanish', () => {
    const changes = [{ field: 'Dues Tracking', oldValue: 'Off', newValue: 'On' }, { field: 'Dues Paid', oldValue: '', newValue: '2 member(s) marked as paid' }]
    const body = '⚙️ **Commissioner Update — League Dues Tracker**\n• Dues Tracking: Off → On\n• Dues Paid:  → 2 member(s) marked as paid'
    expect(commissionerNote('League Dues Tracker', changes)).toBe(body)
    for (const language of ['en', undefined, null]) expect(leaguePostText(body, row('League Dues Tracker', changes), language)).toBe(body)
    expect(leaguePostText(body, row('League Dues Tracker', changes), 'es')).toBe(
      '⚙️ **Aviso del comisionado — Seguimiento de cuotas de la liga**\n• Seguimiento de cuotas: Desactivado → Activado\n• Cuotas pagadas: 2 miembros marcados como pagados',
    )
  })

  it('reads counts, dates, money and codes in Spanish', () => {
    expect(read('League Dues Tracker', ['Dues Amount', '(none)', '$50'], ['Dues Due Date', '2026-09-01', '(none)'], ['Dues Paid', '', '1 member(s) marked as paid'])).toEqual([
      '• Monto de la cuota: (sin definir) → $50', '• Fecha límite de la cuota: 1 de septiembre de 2026 → (sin definir)', '• Cuotas pagadas: 1 miembro marcado como pagado',
    ])
    expect(read('Devy Settings', ['Taxi lock deadline', 'none', '2026-09-01T17:30:00.000Z'])).toEqual(['• Fecha límite del taxi: sin fecha → 1 de septiembre de 2026, 17:30 UTC'])
    expect(read('League Renewal', ['Members Removed', '', '3 member(s)'], ['Season', '2026', '2027'])).toEqual(['• Miembros retirados: 3 miembros', '• Temporada: 2026 → 2027'])
    expect(read('Roster Settings', ['Roster Template', 'redraft', 'best_ball'], ['WR', '2', '3'], ['IR', '1', '2'])).toEqual([
      '• Modelo de plantilla: Redraft → Best Ball', '• WR: 2 → 3', '• Lesionados (IR): 1 → 2',
    ])
  })

  it('never changes a name the commissioner typed, even one that is also a setting', () => {
    expect(read('Division Settings', ['Number of Divisions', 'None', '2'], ['Division Names', '(none)', 'Free, On'], ['Division Names', 'Free', 'On'])).toEqual([
      '• Número de divisiones: Ninguna → 2', '• Nombres de las divisiones: (sin definir) → Free, On', '• Nombres de las divisiones: Free → On',
    ])
  })

  it('leaves an edited note, a note without its saved changes and other system posts as written', () => {
    const changes = [{ field: 'Season', oldValue: '2026', newValue: '2027' }]
    const body = commissionerNote('League Renewal', changes)
    const rows: [string, Record<string, unknown>][] = [
      [`${body} (see you there)`, row('League Renewal', changes)],
      [body, { isSystemMessage: true, category: 'League Renewal' }],
      [body, { category: 'League Renewal', changes }],
      [body, { ...row('League Renewal', changes), changes: [{ field: 'Season' }] }],
      ['🎲 Draft order randomized 3 times', { isSystemMessage: true, category: 'Draft order', order: ['A'] }],
    ]
    for (const [text, meta] of rows) expect(leaguePostText(text, meta, 'es')).toBe(text)
  })
})

/** Everything that posts a note. List a new writer here: its words need Spanish too. */
const L = 'app/api/commissioner/leagues/[leagueId]'
const WRITERS = [
  'app/api/c2c/settings/route.ts', 'app/api/devy/route.ts', `${L}/division-settings/route.ts`, `${L}/dues/route.ts`, `${L}/renew/route.ts`,
  `${L}/rookie-draft-order/live/route.ts`, `${L}/rookie-draft-order/route.ts`, 'lib/roster-engine/saveCommissionerRoster.ts',
]

describe('every note has its Spanish words', () => {
  it.each(WRITERS)('%s', (file) => {
    const source = readFileSync(file, 'utf8')
    const calls = source.match(/await notifyCommissionerChange\([^\n]*/g) ?? []
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      const categories = [...call.matchAll(/'([^']+)'/g)].map((m) => m[1])
      if (categories.length === 0) expect(call).toContain('LOTTERY_SETTINGS_CATEGORY')
      for (const category of categories) expect(hasSpanishCategory(category), category).toBe(true)
    }
    for (const [, field] of source.matchAll(/field: '([^']+)',\s*oldValue/g)) expect(hasSpanishField(field), field).toBe(true)
    for (const [, value] of source.matchAll(/(?:oldValue|newValue): '([^']+)'/g)) expect(hasSpanishValue(value), value).toBe(true)
  })

  it('names and values built from parts', () => {
    expect(hasSpanishCategory(LOTTERY_SETTINGS_CATEGORY)).toBe(true)
    for (const field of ['Number of Divisions', 'Number of Tribes', 'Division Names', 'Tribe Names', 'Rookie Draft Order Mode', 'Rookie Draft Auto-Order', 'Rookie order: nonPlayoff', 'Rookie order: playoff', 'Rookie order: withinRound']) {
      expect(hasSpanishField(field), field).toBe(true)
    }
    for (const value of [
      'On', 'Off', 'None', '(none)', 'Paid', 'Free', 'Worst to First', 'Reverse Max PF', 'reverse_max_pf', 'reverse_points_for', 'reverse_record', 'finish_then_seed', 'worse_seed',
      'Division winners take the top seeds', 'Division winners guaranteed a spot, seeded by record', 'No playoff advantage', 'Division rivals played twice', 'Division rivals played once',
      ...Object.values(SPECIAL_ROOKIE_ORDER_LABELS), ...Object.values(LOTTERY_FORMAT_LABELS), ...Object.values(LOTTERY_RANKING_LABELS), ...Object.values(LIVE_ORDER_LABELS),
    ]) expect(hasSpanishValue(value), value).toBe(true)
  })

  it('every Devy and C2C setting and option', () => {
    for (const [key, spec] of [...Object.entries(DEVY_LEGACY_FIELDS), ...Object.entries(C2C_LEGACY_FIELDS)]) {
      expect(hasSpanishField(LEGACY_CHAT_LABELS[key]), key).toBe(true)
      if (spec.kind === 'enum') for (const value of spec.values) expect(hasSpanishValue(value), value).toBe(true)
    }
    for (const value of ['on', 'off', 'none']) expect(hasSpanishValue(value)).toBe(true)
  })

  it('every roster template and slot in every sport; position codes are shared', () => {
    const templates = [NFL_ROSTER_TEMPLATES, NCAAF_ROSTER_TEMPLATES, NBA_ROSTER_TEMPLATES, NCAAB_ROSTER_TEMPLATES, MLB_ROSTER_TEMPLATES, NHL_ROSTER_TEMPLATES, SOCCER_ROSTER_TEMPLATES].flat()
    expect(templates.length).toBeGreaterThan(50)
    for (const { key } of templates) expect(hasSpanishValue(key), key).toBe(true)
    const slots = [NFL_ROSTER_SLOTS, NCAAF_ROSTER_SLOTS, NBA_ROSTER_SLOTS, NCAAB_ROSTER_SLOTS, MLB_ROSTER_SLOTS, NHL_ROSTER_SLOTS, SOCCER_ROSTER_SLOTS].flat()
    for (const { key } of slots) {
      const shown = key.replace(/_/g, ' ').toUpperCase()
      const positionCode = /^(C2C .+|(SUPER ?)?(FLEX|UTIL)( .+)?|IDP FLEX|TAXI|DEVY|[A-Z0-9]{1,3})$/.test(shown) && !['BN', 'IL', 'IR', 'NA'].includes(shown)
      expect(positionCode || hasSpanishField(shown), shown).toBe(true)
    }
  })
})

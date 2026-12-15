import { expect, it } from 'vitest'
import { matchFantraxRoster } from '../lib/league-import/fantrax/matchFantraxRoster'

const teams = { a: { id: 'a', name: 'Rivers' } }
const rows = [{ teamId: 'a', teamName: '12 Rivers' }, { teamId: 'b', teamName: 'Rivers' }]
it('maps the selected display name to the durable ID before using a roster label', () => {
  expect(matchFantraxRoster(rows, teams, ' rivers ')).toBe(rows[0])
  expect(matchFantraxRoster(rows, teams, 'Rivers', 'b')).toBe(rows[1])
  expect(matchFantraxRoster(rows, teams, 'Rivers', 'missing')).toBeUndefined()
  expect(matchFantraxRoster(rows.slice(1), teams, 'Rivers')).toBeUndefined()
})
it('refuses ambiguous display names and preserves the unique legacy fallback', () => {
  expect(matchFantraxRoster(rows, { ...teams, b: { id: 'b', name: 'Rivers' } }, 'Rivers')).toBeUndefined()
  expect(matchFantraxRoster(rows, {}, 'Rivers')).toBe(rows[1])
  expect(matchFantraxRoster([...rows, rows[1]], {}, 'Rivers')).toBeUndefined()
})

import { describe, expect, it } from 'vitest'
import { latestNbaInjuryPublication, parseNbaInjuryReport, type NbaReportText } from '@/lib/injuries/nbaInjuryReport'

const line = (y: number, ...cells: [number, string][]): NbaReportText[] =>
  cells.map(([x, text]) => ({ x, y, text }))
const header = line(480, [23, 'Game Date'], [200, 'Matchup'], [264, 'Team'], [425, 'Player'], [586, 'Current'], [666, 'Reason'])

describe('NBA official injury reports', () => {
  it('selects the latest available NBA publication on the Eastern clock', () => {
    const base = 'https://ak-static.cms.nba.com/referee/injury/Injury-Report_'
    const index = [base + '2026-12-07_06_30PM.pdf', base + '2026-12-07_06_00PM.pdf', base + '2026-12-07_06_15PM.pdf'].join(' ')
    expect(latestNbaInjuryPublication(index, new Date('2026-12-07T23:22:00Z'))).toMatchObject({
      url: base + '2026-12-07_06_15PM.pdf', reportedAt: new Date('2026-12-07T23:15:00Z'),
    })
    expect(latestNbaInjuryPublication(index, new Date('2026-12-09T15:00:00Z'))).toBeNull()
  })

  it('preserves team and date across pages, joins split reasons, and prefers tonight’s game', () => {
    const first = [
      ...header,
      ...line(440, [24, '12/07/2026'], [201, 'MIA@IND'], [265, 'Miami Heat'], [426, 'No Injuries to Report']),
      ...line(420, [265, 'Indiana Pacers'], [426, 'Sheppard, Ben'], [587, 'Out'], [667, 'Injury/Illness - Left Meniscus Surgery']),
      ...line(390, [201, 'GSW@NOP'], [265, 'Golden State Warriors'], [426, 'Butler III, Jimmy'], [587, 'Out']),
      ...line(397, [667, 'Injury/Illness - Right ACL Repair /']),
      ...line(383, [667, 'Surgery']),
    ]
    const second = [
      ...line(500, [426, 'Payton II, Gary'], [587, 'Out'], [667, 'Injury/Illness - Left Knee Swelling']),
      ...line(460, [265, 'New Orleans Pelicans'], [426, 'NOT YET SUBMITTED']),
      ...line(420, [24, '12/08/2026'], [201, 'GSW@SAC'], [265, 'Golden State Warriors'], [426, 'Payton II, Gary'], [587, 'Questionable']),
    ]
    const report = parseNbaInjuryReport([first, second], '2026-12-07')
    expect(report.teams).toEqual(['miami heat', 'indiana pacers', 'golden state warriors'])
    expect(report.rows.map(({ playerName, status, gameDate }) => [playerName, status, gameDate])).toEqual([
      ['Ben Sheppard', 'Out', '2026-12-07'],
      ['Jimmy Butler III', 'Out', '2026-12-07'],
      ['Gary Payton II', 'Out', '2026-12-07'],
    ])
    expect(report.rows[1]?.reason).toBe('Injury/Illness - Right ACL Repair / Surgery')
  })

  it('fails closed when the report columns do not match', () => {
    expect(() => parseNbaInjuryReport([[]], '2026-12-07')).toThrow(/columns were not found/)
  })
})

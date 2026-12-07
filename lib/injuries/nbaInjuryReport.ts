import { fromZonedTime } from 'date-fns-tz'
import { proTeamKey } from '@/lib/draft-room/proTeamKey'

const REPORT_ZONE = 'America/New_York'
const MAX_REPORT_AGE_MS = 36 * 60 * 60 * 1000
const REPORT_URL = /https:\/\/ak-static\.cms\.nba\.com\/referee\/injury\/Injury-Report_(\d{4}-\d{2}-\d{2})_(\d{2})_(\d{2})(AM|PM)\.pdf/g
const STATUS = new Set(['Available', 'Probable', 'Questionable', 'Doubtful', 'Out'])
const NBA_DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/

export interface NbaInjuryPublication {
  url: string
  reportDay: string
  reportedAt: Date
}

export function latestNbaInjuryPublication(index: string, now: Date): NbaInjuryPublication | null {
  let latest: NbaInjuryPublication | null = null
  for (const [url, reportDay, hours, minutes, period] of index.matchAll(REPORT_URL)) {
    const hour = Number(hours)
    if (hour < 1 || hour > 12 || Number(minutes) > 59) continue
    const military = String(hour % 12 + (period === 'PM' ? 12 : 0)).padStart(2, '0')
    const reportedAt = fromZonedTime(reportDay + 'T' + military + ':' + minutes + ':00', REPORT_ZONE)
    const age = now.getTime() - reportedAt.getTime()
    if (!Number.isFinite(age) || age < 0 || age >= MAX_REPORT_AGE_MS) continue
    if (!latest || reportedAt > latest.reportedAt) latest = { url, reportDay, reportedAt }
  }
  return latest
}

export interface NbaReportText {
  text: string
  x: number
  y: number
}

type TextLine = { y: number; items: NbaReportText[] }

function pageLines(items: readonly NbaReportText[]): TextLine[] {
  const lines = new Map<number, NbaReportText[]>()
  for (const item of items) {
    if (!item.text.trim()) continue
    const y = Math.round(item.y)
    const line = lines.get(y)
    if (line) line.push(item)
    else lines.set(y, [item])
  }
  return [...lines].sort(([a], [b]) => b - a)
    .map(([y, items]) => ({ y, items: items.sort((a, b) => a.x - b.x) }))
}

function cell(line: TextLine, start: number, end = Infinity): string {
  return line.items.filter(item => item.x >= start && item.x < end)
    .map(item => item.text.trim()).join(' ').replace(/(\w)-\s+(?=\w)/g, '$1-')
}

export interface NbaInjuryReportRow {
  playerName: string
  team: string
  gameDate: string
  status: string
  reason: string
}

interface TeamSubmission {
  team: string
  gameDate: string
  rows: NbaInjuryReportRow[]
}

/**
 * The league PDF uses vertically centered cells. Team and date cells are omitted on
 * subsequent rows, including page breaks, and long injury reasons straddle the player
 * baseline. Anchor each reason to the closest player row within the same page.
 */
export function parseNbaInjuryReport(
  pages: readonly (readonly NbaReportText[])[],
  reportDay: string,
): { teams: string[]; rows: NbaInjuryReportRow[] } {
  const lines = pages.map(pageLines)
  const header = lines[0]?.find(line => line.items.some(item => item.text.trim() === 'Matchup') &&
    line.items.some(item => item.text.trim() === 'Team'))
  const column = (name: string) => (header?.items.find(item => item.text.trim() === name)?.x ?? NaN) - 2
  const matchup = column('Matchup')
  const teamColumn = column('Team')
  const playerColumn = column('Player')
  const statusColumn = column('Current')
  const reasonColumn = column('Reason')
  if (!(matchup < teamColumn && teamColumn < playerColumn &&
    playerColumn < statusColumn && statusColumn < reasonColumn)) {
    throw new Error('NBA injury report columns were not found')
  }

  const submissions = new Map<string, TeamSubmission>()
  let gameDate = ''
  let team: string | null = null

  function teamSubmission(): TeamSubmission | null {
    if (!team || !gameDate) throw new Error('NBA injury report row is missing its game or team')
    if (gameDate < reportDay) return null
    const previous = submissions.get(team)
    if (previous?.gameDate === gameDate) return previous
    if (previous && previous.gameDate < gameDate) return null
    const submission = { team, gameDate, rows: [] }
    submissions.set(team, submission)
    return submission
  }

  for (const page of lines) {
    const anchors: { y: number; row: NbaInjuryReportRow }[] = []
    for (const line of page) {
      if (line === header || cell(line, matchup, teamColumn) === 'Matchup') continue
      if (line.items.some(item => item.text.trim() === 'Injury' && item.x < playerColumn) &&
        line.items.some(item => item.text.trim() === 'Report:')) continue
      const rawDate = cell(line, 0, matchup).match(/^(\d{2}\/\d{2}\/\d{4})\b/)?.[1]
      const dateParts = rawDate?.match(NBA_DATE)
      if (dateParts) gameDate = dateParts[3] + '-' + dateParts[1] + '-' + dateParts[2]
      if (/^[A-Z0-9]+@[A-Z0-9]+$/.test(cell(line, matchup, teamColumn))) team = null

      const teamText = cell(line, teamColumn, playerColumn)
      if (teamText && !/^Page\b/.test(teamText)) {
        team = proTeamKey('NBA', teamText)
      }

      const player = cell(line, playerColumn, statusColumn)
      const status = cell(line, statusColumn, reasonColumn)
      const comma = player.lastIndexOf(',')
      if (!STATUS.has(status)) {
        if (/^no injuries to report$/i.test(cell(line, playerColumn))) teamSubmission()
        if (comma > 0 && status) throw new Error('Unrecognized NBA injury designation: ' + status)
        continue
      }
      if (comma < 1 || !player.slice(comma + 1).trim()) throw new Error('Invalid NBA injury player name')
      const submission = teamSubmission()
      if (!submission) continue
      const row = {
        playerName: player.slice(comma + 1).trim() + ' ' + player.slice(0, comma).trim(),
        team: submission.team,
        gameDate: submission.gameDate,
        status,
        reason: '',
      }
      submission.rows.push(row)
      anchors.push({ y: line.y, row })
    }

    for (const line of page) {
      const reason = cell(line, reasonColumn)
      if (!reason) continue
      const anchor = anchors.reduce<{ y: number; row: NbaInjuryReportRow } | undefined>((closest, candidate) =>
        !closest || Math.abs(line.y - candidate.y) < Math.abs(line.y - closest.y) ? candidate : closest, undefined)
      if (anchor && Math.abs(line.y - anchor.y) <= 10) {
        anchor.row.reason = [anchor.row.reason, reason].filter(Boolean).join(' ')
      }
    }
  }

  if (submissions.size === 0) throw new Error('No submitted teams were found in the NBA injury report')
  return { teams: [...submissions.keys()], rows: [...submissions.values()].flatMap(team => team.rows) }
}

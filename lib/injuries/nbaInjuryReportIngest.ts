import 'server-only'

import { getDocument } from 'unpdf/pdfjs'
import { prisma } from '@/lib/prisma'
import { normalizePlayerName } from '@/lib/player-identity/playerIdentityResolution'
import { INJURY_STALE_AFTER_HOURS } from '@/lib/injuries/injuryRecency'
import {
  latestNbaInjuryPublication,
  parseNbaInjuryReport,
  type NbaReportText,
} from '@/lib/injuries/nbaInjuryReport'

export const NBA_OFFICIAL_INJURY_SOURCE = 'nba_official'
const REPORT_INDEX = 'https://www.nba.com/players/injury-report'
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024
const MAX_PAGES = 24

type NbaInjurySyncResult = { fetched: number; written: number; unchanged: boolean; errors: string[] }

/** The cron is the only caller. Request-time injury lookups read SportsInjury. */
async function readNbaDocument(url: string, mediaType: string): Promise<Uint8Array> {
  // db-first-exception: official NBA report ingestion; no vendor fetch on the read path
  const res = await fetch(url, {
    headers: { accept: mediaType },
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
  })
  if (!res.ok) throw new Error('NBA injury report responded ' + res.status)
  if (!res.headers.get('content-type')?.toLowerCase().startsWith(mediaType)) {
    throw new Error('Unexpected NBA injury report content type')
  }
  if (Number(res.headers.get('content-length')) > MAX_DOCUMENT_BYTES) {
    throw new Error('NBA injury report is too large')
  }
  const body = new Uint8Array(await res.arrayBuffer())
  if (body.byteLength > MAX_DOCUMENT_BYTES) throw new Error('NBA injury report is too large')
  return body
}

export async function syncNbaOfficialInjuriesToDb(now = new Date()): Promise<NbaInjurySyncResult> {
  const result: NbaInjurySyncResult = { fetched: 0, written: 0, unchanged: false, errors: [] }
  try {
    const html = new TextDecoder().decode(await readNbaDocument(REPORT_INDEX, 'text/html'))
    const publication = latestNbaInjuryPublication(html, now)
    if (!publication) {
      // The league may publish no report during the offseason.
      result.unchanged = true
      return result
    }

    const task = getDocument({
      data: await readNbaDocument(publication.url, 'application/pdf'),
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      maxImageSize: 1_000_000,
    })
    const pages: NbaReportText[][] = []
    try {
      const pdf = await task.promise
      if (pdf.numPages < 1 || pdf.numPages > MAX_PAGES) throw new Error('Unexpected NBA injury report page count')
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber)
        const { items } = await page.getTextContent()
        pages.push(items.flatMap(item => 'str' in item
          ? [{ text: item.str, x: item.transform[4], y: item.transform[5] }]
          : []))
        page.cleanup()
      }
    } finally {
      await task.destroy()
    }

    const report = parseNbaInjuryReport(pages, publication.reportDay)
    const sport = 'NBA'
    const source = NBA_OFFICIAL_INJURY_SOURCE
    const expiresAt = new Date(publication.reportedAt.getTime() + INJURY_STALE_AFTER_HOURS * 3_600_000)
    const season = Number(publication.reportDay.slice(0, 4)) - (Number(publication.reportDay.slice(5, 7)) < 8 ? 1 : 0)
    const rows = report.rows.map(row => ({
      sport,
      source,
      externalId: row.team + ':' + normalizePlayerName(row.playerName),
      playerName: row.playerName,
      team: row.team,
      status: row.status,
      type: row.reason.replace(/^Injury\/Illness\s*-\s*/i, '') || null,
      date: publication.reportedAt,
      fetchedAt: now,
      expiresAt,
      season,
      raw: { reportUrl: publication.url, gameDate: row.gameDate },
    }))
    result.fetched = rows.length

    const written = await prisma.$transaction(async (tx) => {
      // Direct and scheduled syncs can overlap. Keep the newest publication monotonic.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'nba-official-injuries'}, 0))::text`
      const latest = await tx.sportsInjury.findFirst({
        where: { sport, source, date: { not: null } },
        orderBy: { date: 'desc' },
        select: { date: true },
      })
      if (latest?.date && latest.date >= publication.reportedAt) return null

      // Teams absent from this report keep their last statement until it ages out.
      await tx.sportsInjury.updateMany({
        where: { sport, source, team: { in: report.teams }, expiresAt: { gt: now } },
        data: { expiresAt: now },
      })
      for (const row of rows) {
        await tx.sportsInjury.upsert({
          where: { sport_externalId_source: { sport, externalId: row.externalId, source } },
          create: row,
          update: row,
        })
      }
      return rows.length
    }, { timeout: 25_000 })
    result.unchanged = written === null
    result.written = written ?? 0
  } catch (error) {
    result.errors.push(error instanceof Error ? error.message : String(error))
  }
  return result
}

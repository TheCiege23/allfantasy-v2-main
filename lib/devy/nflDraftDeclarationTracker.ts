import 'server-only'
import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { prisma } from '@/lib/prisma'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { resolveCollegeTeam } from '@/lib/sport-teams/collegeTeamIdentity'
import { loadCollegeTeamIndex } from '@/lib/sport-teams/collegeTeamIndexStore'
import { normalizePositionForStarterEligibility as positionKey } from '@/lib/roster/LineupTemplateValidation'
import { nflDeclarationDraftYear } from '@/lib/league/collegePro/footballDraftDeclarations'

const DAY = 86_400_000
export const NFL_DRAFT_DECLARATIONS_CACHE = 'nfl-draft-declarations:v1:'
const TRACKER_ROOT = 'https://www.nfl.com/news/'

export function nflDraftDeclarationTrackerUrl(year: number): string {
  return `${TRACKER_ROOT}${year}-nfl-draft-underclassmen-tracker-which-college-football-players-intend-to-enter`
}

type Node = DefaultTreeAdapterMap['childNode']
type Entry = { name: string; position: string; school: string }
const children = (node: { childNodes?: Node[] }) => node.childNodes ?? []
const textOf = (node: Node): string => node.nodeName === '#text' && 'value' in node
  ? node.value : 'childNodes' in node ? children(node).map(textOf).join('') : ''

export function parseNflDraftDeclarationTracker(html: string, year: number): Entry[] {
  const entries: Entry[] = []
  let inTracker = false
  let school = ''
  const heading = new RegExp(`^(?:Prospects|Underclassmen) who intend to enter the ${year} NFL Draft$`, 'i')
  function visit(node: Node): void {
    if (!('tagName' in node)) return
    if (node.tagName === 'h2') {
      inTracker = heading.test(textOf(node).trim())
      school = ''
    } else if (inTracker && ['h3', 'h4'].includes(node.tagName)) {
      school = textOf(node).trim()
    } else if (inTracker && school && node.tagName === 'li') {
      const match = textOf(node).trim().match(/^([^,]+),\s*([A-Z]{1,3})(?:\s|$)/)
      if (match) entries.push({ school, name: match[1]!.trim(), position: match[2]! })
      return
    }
    if (!['script', 'style'].includes(node.tagName)) children(node).forEach(visit)
  }
  children(parse(html)).forEach(visit)
  return entries
}

/** Refresh once a day during declaration season. A missing page or identity match changes no roster. */
export async function refreshNflDraftDeclarationTracker(now = new Date()) {
  const month = now.getUTCMonth()
  if (month > 4 && month < 10) return { skipped: 'outside declaration season' }
  const year = nflDeclarationDraftYear(now)
  const cacheKey = NFL_DRAFT_DECLARATIONS_CACHE + year
  const cached = await prisma.sportsDataCache.findUnique({ where: { cacheKey }, select: { data: true } })
  const fetchedAt = (cached?.data as { fetchedAt?: string } | null)?.fetchedAt
  if (fetchedAt && now.getTime() - Date.parse(fetchedAt) < DAY) return { skipped: 'within cadence' }
  const source = nflDraftDeclarationTrackerUrl(year)
  const response = await fetch(source, { signal: AbortSignal.timeout(6000), redirect: 'error' })
  if (!response.ok) return { skipped: 'tracker unavailable' }
  const declarations = parseNflDraftDeclarationTracker(await response.text(), year)
  const index = await loadCollegeTeamIndex(now.getTime())
  if (!declarations.length || !index) return { skipped: 'tracker or college identity index unavailable' }
  const names = [...new Set(declarations.map(({ name }) => normalizeMatchName(name)))]
  const prospects = await prisma.devyPlayer.findMany({
    where: { sport: 'NCAAF', cfbdId: { not: null }, OR: [
      { normalizedName: { in: names } },
      ...declarations.map(({ name }) => ({ name: { equals: name, mode: 'insensitive' as const } })),
    ] },
    select: { cfbdId: true, name: true, school: true, position: true },
  })
  const schoolKey = (value: string) => resolveCollegeTeam(value, index)?.school
  const entries = declarations.flatMap((entry) => {
    const school = schoolKey(entry.school)
    if (!school) return []
    const candidates = prospects.filter((prospect) => schoolKey(prospect.school) === school &&
      normalizeMatchName(prospect.name) === normalizeMatchName(entry.name) && positionKey(prospect.position) === positionKey(entry.position))
    const ids = new Set(candidates.flatMap(({ cfbdId }) => cfbdId ? [cfbdId] : []))
    if (ids.size !== 1) return []
    return [{ athleteId: [...ids][0]!, name: entry.name, position: entry.position }]
  })
  const data = { year, fetchedAt: now.toISOString(), source, entries }
  const expiresAt = new Date(now.getTime() + 150 * DAY)
  await prisma.sportsDataCache.upsert({
    where: { cacheKey }, create: { cacheKey, data, expiresAt }, update: { data, expiresAt },
  })
  return { linked: entries.length, unmatched: declarations.length - entries.length }
}

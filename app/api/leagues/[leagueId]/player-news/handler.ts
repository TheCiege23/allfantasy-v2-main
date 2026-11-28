import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { resolveLeagueAccess } from '@/lib/league-access'
import { classifyPlayerNewsCategory } from '@/lib/news/player-news-category'
import { isCollegeStoryForProSport } from '@/lib/news/breakingNews'

export const dynamic = 'force-dynamic'

/**
 * GET /api/leagues/[leagueId]/player-news — the league's News tab, newest first, in THIS LEAGUE'S SPORT ONLY.
 *   ?scope=sport           every story in the sport (owner, 2026-11-28: "news tab should show news for that sport
 *                          only! updates on trades, injuries, releases, call ups")
 *   ?names=A,B,C           stories about those players (the viewer's roster: the tab's "My players")
 * Each item carries a `kind` (injury · trade · signing · roster · other) from the shared classifier.
 *
 * Postgres only: reads `SportsNews`, which the news sync writes. No provider is called. Gated like
 * the league's other reads (`resolveLeagueAccess`). Matches a story on its primary player OR any player
 * it mentions (`playerNames`), case-insensitively on the primary name.
 */
export type LeaguePlayerNewsItem = {
  id: string
  title: string
  body: string | null
  source: string
  url: string | null
  playerName: string | null
  imageUrl: string | null
  publishedAt: string | null
  /** injury (incl. suspensions) · trade · signing (signings and releases) · roster (call-ups, IR moves) · other. */
  kind?: LeagueNewsKind
}

export type LeagueNewsKind = 'injury' | 'trade' | 'signing' | 'roster' | 'other'

export function leagueNewsKind(title: string, body: string | null): LeagueNewsKind {
  const c = classifyPlayerNewsCategory(title, body)
  if (c === 'injury' || c === 'suspension') return 'injury'
  if (c === 'trade') return 'trade'
  if (c === 'signing' || c === 'release') return 'signing'
  if (c === 'roster_move') return 'roster'
  // The shared classifier is football-first: an MLB/NHL "placed on 10-day IL" or "call up" reads as plain news.
  const text = `${title} ${body ?? ''}`
  if (INJURED_LIST.test(text)) return 'injury'
  if (CALL_UP.test(text)) return 'roster'
  return 'other'
}
const INJURED_LIST = /\b(placed on|lands? on|to) (the )?(\d+-day )?(IL|injured list|injured reserve|LTIR)\b/i
const CALL_UP = /\b(call(s|ed)?[- ]up|recall(s|ed)?|optioned|promot(es|ed)|sent down|designated for assignment|DFA'?d|reassigned to|activated from)\b/i

/*
 * A story filed under the wrong sport. Ingestion tags some general sports headlines as NFL (sync-helper's
 * top-headlines pass), so a league's feed could carry another sport's story. An article whose URL sits in a
 * different sport's section is dropped; a URL with no section is kept.
 */
const SECTION_SPORT: Record<string, string> = {
  nfl: 'NFL', nba: 'NBA', nhl: 'NHL', mlb: 'MLB', wnba: 'WNBA', soccer: 'SOCCER',
  'college-football': 'NCAAF', 'mens-college-basketball': 'NCAAB', 'womens-college-basketball': 'NCAAW',
  golf: 'GOLF', tennis: 'TENNIS', mma: 'MMA', boxing: 'BOXING', f1: 'F1', racing: 'RACING', olympics: 'OLYMPICS',
}
export function urlNamesOtherSport(sport: string, url: string | null | undefined): boolean {
  if (!url) return false
  let path: string
  try {
    path = new URL(url).pathname.toLowerCase()
  } catch {
    return false
  }
  const first = path.split('/').filter(Boolean).find((seg) => SECTION_SPORT[seg])
  return Boolean(first && SECTION_SPORT[first] !== String(sport).toUpperCase())
}

const MAX_NAMES = 60
const LIMIT = 30
const SPORT_LIMIT = 60

export async function GET(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await ctx.params
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ((await resolveLeagueAccess(leagueId, userId)) == null) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const names = [
    ...new Set(
      String(req.nextUrl.searchParams.get('names') || '')
        .split(',')
        .map((n) => n.trim())
        .filter((n) => n.length > 1),
    ),
  ].slice(0, MAX_NAMES)
  const sportScope = req.nextUrl.searchParams.get('scope') === 'sport'
  if (!sportScope && names.length === 0) return NextResponse.json({ items: [] })

  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true } }).catch(() => null)
  const sport = String(league?.sport ?? 'NFL')

  const rows = await prisma.sportsNews
    .findMany({
      where: {
        sport: { equals: sport, mode: 'insensitive' },
        ...(sportScope ? {} : { OR: [{ playerName: { in: names, mode: 'insensitive' as const } }, { playerNames: { hasSome: names } }] }),
      },
      orderBy: { publishedAt: 'desc' },
      // A margin past the limit: rows filed under the wrong sport drop out below.
      take: (sportScope ? SPORT_LIMIT : LIMIT) + 20,
      select: { id: true, title: true, content: true, description: true, source: true, sourceUrl: true, playerName: true, imageUrl: true, publishedAt: true },
    })
    .catch(() => null)
  if (rows == null) return NextResponse.json({ error: 'News is unavailable right now' }, { status: 503 })

  const items: LeaguePlayerNewsItem[] = rows
    .filter((r) => !urlNamesOtherSport(sport, r.sourceUrl) && !isCollegeStoryForProSport(sport, r.sourceUrl))
    .slice(0, sportScope ? SPORT_LIMIT : LIMIT)
    .map((r) => ({
    id: r.id,
    title: r.title,
    body: r.description ?? r.content ?? null,
    source: r.source,
    url: r.sourceUrl ?? null,
    playerName: r.playerName ?? null,
    imageUrl: r.imageUrl ?? null,
    publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
    kind: leagueNewsKind(r.title, r.description ?? r.content ?? null),
  }))
  return NextResponse.json({ items })
}

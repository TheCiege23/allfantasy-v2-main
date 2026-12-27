import 'server-only'

import { prisma } from '@/lib/prisma'
import { getLatestNews } from '@/lib/data/news'
import { listInjuryFacts } from '@/lib/injuries/injuryReadPort'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { authoritativeRowsBySleeperId, positionGroupsAgree } from '@/lib/player-match/authoritativePlayerRow'
import { normalizeTeamAbbrev } from '@/lib/team-abbrev'
import { getNewsApiEverythingDbFirst } from '@/lib/news/newsapi-cache'
import { SUPPORTED_SPORTS, type SupportedSport } from '@/lib/sport-scope'
import { isCollegeScopeSport } from '@/lib/college/conferenceScope'

const NL = String.fromCharCode(10)

type NamesakeRow = { name: string; position: string | null; team: string | null }

/**
 * The one namesake a set of stat rows belongs to, or null. Every row must name a club, and must
 * agree — same club, or same position group — with exactly one namesake, the same one throughout.
 * A row that fits two men (his club is one's, his position the other's) or none decides nothing.
 */
export function soleNamesakeForStatRows<N extends NamesakeRow>(
  rows: ReadonlyArray<{ team: string | null; position: string | null }>,
  namesakes: readonly N[],
): N | null {
  let owner: N | null = null
  for (const row of rows) {
    const club = normalizeTeamAbbrev(row.team)
    if (!club) return null
    const fits = namesakes.filter(
      (n) => normalizeTeamAbbrev(n.team) === club || positionGroupsAgree(row.position, n.position),
    )
    if (fits.length !== 1) return null
    if (owner && owner !== fits[0]) return null
    owner = fits[0]!
  }
  return owner
}

type StandingLine = {
  teamName: string
  rank: number | null
  points: number | null
  won: number | null
  lost: number | null
  diff: number
}

/**
 * Better record first: win percentage, then wins, then point differential. With no losses stored
 * (college football, until 2026-12-26) the percentages all tie and the wins decide.
 */
function byRecord(a: StandingLine, b: StandingLine): number {
  const pct = (t: StandingLine) => (t.won ?? 0) / Math.max(1, (t.won ?? 0) + (t.lost ?? 0))
  return pct(b) - pct(a) || (b.won ?? 0) - (a.won ?? 0) || b.diff - a.diff
}

const SPORT_NEWS_QUERY: Record<SupportedSport, string> = {
  NFL: '(NFL OR "fantasy football") AND (injury OR trade OR lineup)',
  NBA: '(NBA OR "fantasy basketball") AND (injury OR trade OR lineup)',
  NHL: '(NHL OR "fantasy hockey") AND (injury OR trade OR lineup)',
  MLB: '(MLB OR "fantasy baseball") AND (injury OR trade OR lineup)',
  NCAAF: '("college football" OR NCAAF OR CFB) AND (injury OR depth chart)',
  NCAAB: '("college basketball" OR NCAAB OR CBB) AND (injury OR lineup)',
  SOCCER: '(soccer OR MLS OR UEFA) AND (injury OR suspension)',
}

export type ChimmyDataDigest = {
  text: string
  sources: string[]
  freshness: {
    overallLastSyncedAt: string | null
    perSource: Record<string, string | null>
  }
  readiness: Record<string, {
    hasSchedules: boolean
    hasLiveScores: boolean
    hasStandings: boolean
    hasInjuries: boolean
    hasNews: boolean
    hasPlayerStats: boolean
    hasRankings: boolean
    missingData: string[]
  }>
}

/**
 * The rows of a sport's newest stored season. Rows are kept for six hours, so when a season changes
 * over, last season's sit beside the new ones and one list could name a team twice or rank last
 * season's leaders. Keys are `{SPORT}:standings:{season}:{TEAM}`.
 */
function latestSeasonRows<T extends { cacheKey: string }>(rows: T[]): T[] {
  const seasonOf = (row: T) => row.cacheKey.split(':')[2] ?? ''
  const latest = rows.reduce((max, row) => (seasonOf(row) > max ? seasonOf(row) : max), '')
  return rows.filter((row) => seasonOf(row) === latest)
}

/**
 * Deterministic injury + player-news rows (fed by Rolling Insights / API chain / importers) plus optional NewsAPI lines.
 */
export async function buildChimmySportDataDigest(args: {
  sport: SupportedSport | 'all'
  question?: string
  timezone?: string
  includeNewsApi?: boolean
}): Promise<ChimmyDataDigest> {
  const sources: string[] = []
  const chunks: string[] = []
  const sourceFreshness: Record<string, string | null> = {}
  const readiness: ChimmyDataDigest['readiness'] = {}
  const questionLower = String(args.question ?? '').toLowerCase()
  const timezone = args.timezone ?? 'America/New_York'
  const now = new Date()
  const lookback = new Date(now.getTime() - 48 * 60 * 60 * 1000)
  const lookahead = new Date(now.getTime() + 72 * 60 * 60 * 1000)

  const sports: SupportedSport[] =
    args.sport === 'all' ? [...SUPPORTED_SPORTS] : [args.sport]

  /*
   * ⚠ A DECISION QUESTION NEEDS GAMES AND STATS EVEN WITHOUT SAYING SO. These
   * gates keep the digest from bloating every prompt, but they were purely
   * literal: "who should I flex?" contains none of `game|schedule|score|...`, so
   * kickoff times, opponents, final results and player stats were all withheld
   * from exactly the questions that turn on them. A start/sit call made without
   * knowing whether the game has already finished is the worst kind of wrong —
   * confident and checkable.
   *
   * Keep this in sync with `requiresLeagueGrounding` in the chat route, which
   * recognises the same class of question for a different purpose.
   */
  const DECISION_INTENT =
    /\b(start|sit|flex|bench|lineup|play|accept|reject|counter|trade|drop|add|claim|waiver|pickup|injur\w*|matchup|opponent|week|bye|roster)\b/

  const wantsGames =
    questionLower.length === 0 ||
    DECISION_INTENT.test(questionLower) ||
    /\b(game|games|tonight|today|schedule|scores?|final|playoff|series|record|standing|standings|draft)\b/.test(
      questionLower
    )
  const wantsTransactions =
    questionLower.length === 0 || /\b(trade|signed|signing|waived|waiver|released|transaction)\b/.test(questionLower)
  const wantsPlayerStats =
    questionLower.length === 0 ||
    DECISION_INTENT.test(questionLower) ||
    /\b(points?|stats?|yards?|rebounds?|assists?|goals?|historic|history)\b/.test(questionLower)

  const formatEt = (date: Date | null | undefined): string => {
    if (!date) return 'TBD'
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      }).format(date)
    } catch {
      return date.toISOString()
    }
  }

  const extractPlayerMentions = (input: string): string[] => {
    if (!input) return []
    const tokens = input
      .split(/\s+/)
      .map((t) => t.replace(/[^a-zA-Z'.-]/g, ''))
      .filter(Boolean)
    const out: string[] = []
    for (let i = 0; i < tokens.length - 1; i += 1) {
      const a = tokens[i] ?? ''
      const b = tokens[i + 1] ?? ''
      if (/^[A-Z]/.test(a) && /^[A-Z]/.test(b) && a.length > 1 && b.length > 1) {
        const name = `${a} ${b}`
        if (!out.includes(name)) out.push(name)
      }
    }
    return out.slice(0, 6)
  }
  const playerMentions = extractPlayerMentions(args.question ?? '')

  const toIso = (value: Date | string | null | undefined): string | null => {
    if (!value) return null
    const stamp = value instanceof Date ? value.getTime() : new Date(value).getTime()
    if (!Number.isFinite(stamp)) return null
    return new Date(stamp).toISOString()
  }

  const maxIso = (values: Array<Date | string | null | undefined>): string | null => {
    let max = 0
    for (const value of values) {
      if (!value) continue
      const stamp = value instanceof Date ? value.getTime() : new Date(value).getTime()
      if (Number.isFinite(stamp) && stamp > max) {
        max = stamp
      }
    }
    return max > 0 ? new Date(max).toISOString() : null
  }

  const setSourceFreshness = (sourceKey: string, values: Array<Date | string | null | undefined>) => {
    sourceFreshness[sourceKey] = maxIso(values)
  }

  const ensureReadiness = (sport: SupportedSport) => {
    readiness[sport] ??= {
      hasSchedules: false,
      hasLiveScores: false,
      hasStandings: false,
      hasInjuries: false,
      hasNews: false,
      hasPlayerStats: false,
      hasRankings: false,
      missingData: [],
    }
    return readiness[sport]
  }

  for (const sp of sports) {
    const sportReady = ensureReadiness(sp)
    const [newsRows, injRows, gameRows, standingsRows, transactionRows] = await Promise.all([
      getLatestNews(sp, args.sport === 'all' ? 8 : 20),
      // The canonical injury read port: TTL-respected, one row per player,
      // freshest source wins, and it reports its own staleness.
      //
      // This previously called getInjuryReport, which reads injury_report_records
      // and only refreshes when that table is EMPTY. It has not been empty since
      // April, so Chimmy was handed 108-day-old designations with no date on them
      // and stated them as current, while the live feed sat one table away.
      // A fallback written for absence does nothing about staleness.
      listInjuryFacts({ sport: sp, limit: args.sport === 'all' ? 12 : 35, designationsOnly: true }),
      wantsGames
        ? prisma.sportsGame.findMany({
            where: {
              sport: sp,
              startTime: {
                gte: lookback,
                lte: lookahead,
              },
            },
            orderBy: { startTime: 'asc' },
            take: args.sport === 'all' ? 8 : 12,
          })
        : Promise.resolve([]),
      wantsGames
        ? /*
           * 🛑 `startsWith`, NEVER `contains`. This table has about 4.4 million rows. A prefix is read
           * from the key's own index; a `contains` read every unexpired row, once per sport, inside a
           * chat request (about 1 s on average and 10.2 s at worst, 2026-12-24 to 12-25). Every writer
           * puts the sport first (`NFL:standings:2026:KC`).
           *
           * No `take`: the best teams are picked below, so every team has to be read. It was 40, which
           * left out most of college (138 football teams, 365 basketball). The prefix is the limit: one
           * row per team, about 128 KB for the largest sport.
           */
          prisma.sportsDataCache.findMany({
            where: {
              OR: [
                { cacheKey: { startsWith: `${sp}:standings:` } },
                { cacheKey: { startsWith: `${sp.toLowerCase()}:standings:` } },
              ],
              expiresAt: { gte: now },
            },
            orderBy: { cacheKey: 'asc' },
          })
        : Promise.resolve([]),
      wantsTransactions
        ? prisma.sportsNews.findMany({
            where: {
              sport: sp,
              OR: [
                { title: { contains: 'trade', mode: 'insensitive' } },
                { title: { contains: 'signed', mode: 'insensitive' } },
                { title: { contains: 'waive', mode: 'insensitive' } },
                { title: { contains: 'release', mode: 'insensitive' } },
              ],
            },
            orderBy: { publishedAt: 'desc' },
            take: args.sport === 'all' ? 6 : 10,
          })
        : Promise.resolve([]),
    ])

    if (gameRows.length) {
      sportReady.hasSchedules = true
      sportReady.hasLiveScores = true
      const sourceKey = `games_${sp}`
      sources.push(sourceKey)
      setSourceFreshness(sourceKey, gameRows.map((g) => g.updatedAt ?? g.startTime))
      chunks.push(
        `### ${sp} — Upcoming/recent games (DB)
${gameRows
  .map(
    (g) =>
      `- ${g.awayTeam} @ ${g.homeTeam} — ${g.awayScore ?? '-'}-${g.homeScore ?? '-'} (${g.status ?? 'Scheduled'}) · ${formatEt(g.startTime)}`
  )
  .join('\n')}`
      )
    }

    if (standingsRows.length) {
      sportReady.hasStandings = true
      /*
       * A stored rank is the team's place in its own CONFERENCE. The pro leagues have two, so every
       * leader fits and equal ranks stay in key order. College has 11 leaders in football and 32 in
       * basketball, more than there are lines: the better records go first, and the heading says what
       * the number means.
       */
      const isCollege = isCollegeScopeSport(sp)
      const seasonRows = latestSeasonRows(standingsRows)
      const parsed = seasonRows
        .map((row): StandingLine | null => {
          const data = row.data as Record<string, unknown>
          const teamName = String(data.teamName ?? data.team ?? '')
          const rank = typeof data.position === 'number' ? data.position : null
          const points = typeof data.points === 'number' ? data.points : null
          const won = typeof data.won === 'number' ? data.won : null
          const lost = typeof data.lost === 'number' ? data.lost : null
          const pointsFor = typeof data.pointsFor === 'number' ? data.pointsFor : 0
          const pointsAgainst = typeof data.pointsAgainst === 'number' ? data.pointsAgainst : 0
          if (!teamName) return null
          return { teamName, rank, points, won, lost, diff: pointsFor - pointsAgainst }
        })
        .filter((r): r is StandingLine => Boolean(r))
        .sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999) || (isCollege ? byRecord(a, b) : 0))
        .slice(0, args.sport === 'all' ? 4 : 8)

      if (parsed.length) {
        const sourceKey = `standings_${sp}`
        sources.push(sourceKey)
        setSourceFreshness(
          sourceKey,
          seasonRows.map((row) => {
            const cacheRow = row as typeof row & { updatedAt?: Date | string | null }
            return cacheRow.updatedAt ?? row.createdAt ?? row.expiresAt
          })
        )
        chunks.push(
          `### ${sp} — Standings snapshot (DB)${isCollege ? ' (# = place in own conference, not national rank)' : ''}
${parsed
  .map(
    (row) =>
      `- #${row.rank ?? '?'} ${row.teamName}${row.points != null ? ` · pts ${row.points}` : ''}${
        row.won != null || row.lost != null ? ` · W-L ${row.won ?? '?'}-${row.lost ?? '?'}` : ''
      }`
  )
  .join('\n')}`
        )
      }
    }

    if (newsRows.length) {
      sportReady.hasNews = true
      const sourceKey = `player_news_${sp}`
      sources.push(sourceKey)
      setSourceFreshness(sourceKey, newsRows.map((n) => n.publishedAt))
      chunks.push(
        `### ${sp} — Player news (DB / sports ingest)\n${newsRows
          .slice(0, args.sport === 'all' ? 6 : 15)
          .map(
            (n) =>
              `- ${n.headline}${n.playerName ? ` — ${n.playerName}` : ''}${n.team ? ` (${n.team})` : ''} [${n.source}] ${n.publishedAt.toISOString().slice(0, 10)}`
          )
          .join('\n')}`
      )
    } else {
      const legacyNewsRows = await prisma.sportsNews.findMany({
        where: { sport: sp },
        orderBy: { publishedAt: 'desc' },
        take: args.sport === 'all' ? 6 : 15,
      })
      if (legacyNewsRows.length) {
        sportReady.hasNews = true
        const sourceKey = `sports_news_${sp}`
        sources.push(sourceKey)
        setSourceFreshness(sourceKey, legacyNewsRows.map((n) => n.publishedAt ?? n.fetchedAt ?? n.updatedAt))
        chunks.push(
          `### ${sp} - Sports news (DB cache)\n${legacyNewsRows
            .map(
              (n) =>
                `- ${n.title}${n.playerName ? ` - ${n.playerName}` : ''}${n.team ? ` (${n.team})` : ''} [${n.source}] ${
                  n.publishedAt ? n.publishedAt.toISOString().slice(0, 10) : 'recent'
                }`
            )
            .join('\n')}`
        )
      }
    }

    // Injuries are rendered ONLY when the feed is alive, and every line carries
    // its own age. A stale designation is a confident false statement about a
    // real player's availability — worse than saying nothing, because the model
    // has no way to tell it is old and will present it as today's news.
    //
    // When the feed is stale or empty we say so and mark the category missing,
    // rather than reaching for the older table. Falling back to staler data is
    // what produced the three-month-old report in the first place.
    const injuryFacts = injRows.facts ?? []
    const freshInjuries = injuryFacts.filter((f) => !f.stale)

    if (freshInjuries.length > 0) {
      sportReady.hasInjuries = true
      const sourceKey = `injury_facts_${sp}`
      sources.push(sourceKey)
      setSourceFreshness(sourceKey, freshInjuries.map((f) => f.fetchedAt))
      const newestIso = injRows.newestFetchedAt
        ? injRows.newestFetchedAt.toISOString().slice(0, 10)
        : 'unknown'
      chunks.push(
        `### ${sp} — Injury report (live feed, newest ${newestIso})
${freshInjuries
          .slice(0, args.sport === 'all' ? 12 : 35)
          .map((f) => {
            const age = f.ageHours < 24
              ? `${Math.max(0, Math.round(f.ageHours))}h ago`
              : `${Math.round(f.ageHours / 24)}d ago`
            // A null status means no designation was stated. It does NOT mean
            // healthy, and must not be rendered as though it did.
            const status = f.status ?? 'no designation stated'
            const detail = f.description ? ` — ${String(f.description).slice(0, 120)}` : ''
            const part = f.type ? ` [${f.type}]` : ''
            return `- ${f.playerName}${f.team ? ` (${f.team})` : ''}: ${status}${part}${detail} (reported ${age})`
          })
          .join(NL)}`
      )
    } else {
      const reason = injuryFacts.length > 0
        ? 'every row in the feed is past its freshness window'
        : 'no live injury feed for this sport'
      chunks.push(
        `### ${sp} — Injury report
UNAVAILABLE: ${reason}. Do not state or imply any player's injury status for ${sp}; say the feed is unavailable instead.`
      )
    }

    // Game weather. The forecast pipeline exists and runs — /api/weather/refresh-cron
    // every three hours, OpenWeatherMap key verified live — but nothing in the
    // Chimmy path ever read it, so the assistant could not answer "is it going to
    // be windy in Buffalo" despite the row sitting in the database.
    //
    // Only unexpired rows are used. A lapsed forecast is not a forecast, and the
    // read paths that honour expiresAt are the reason the TTL had to be raised to
    // outlive the refresh cadence.
    if (wantsGames) {
      const weatherRows = await prisma.weatherCache
        .findMany({
          where: { sport: sp, expiresAt: { gt: now } },
          orderBy: { forecastForTime: 'asc' },
          take: args.sport === 'all' ? 4 : 10,
        })
        .catch(() => [] as Array<Record<string, unknown>>)

      if (weatherRows.length) {
        const sourceKey = `weather_${sp}`
        sources.push(sourceKey)
        setSourceFreshness(sourceKey, weatherRows.map((w: any) => w.fetchedAt))
        chunks.push(
          `### ${sp} — Game weather (forecast)${NL}${weatherRows
            .map((w: any) => {
              const indoors = Boolean(w.isIndoor || w.isDome || w.roofClosed)
              if (indoors) {
                // Stating the roof matters more than the number: an indoor game
                // has no weather effect, and quoting a temperature invites one.
                return `- ${w.cacheKey ?? 'venue'}: indoors — weather not a factor`
              }
              const bits: string[] = []
              if (typeof w.temperatureF === 'number') bits.push(`${Math.round(w.temperatureF)}F`)
              if (w.conditionLabel) bits.push(String(w.conditionLabel))
              if (typeof w.windSpeedMph === 'number') bits.push(`wind ${Math.round(w.windSpeedMph)}mph`)
              if (typeof w.precipChancePct === 'number') bits.push(`precip ${Math.round(w.precipChancePct)}%`)
              const when = w.forecastForTime ? formatEt(new Date(w.forecastForTime)) : 'time TBD'
              return `- ${w.cacheKey ?? 'venue'} (${when}): ${bits.length ? bits.join(', ') : 'no readings'}`
            })
            .join(NL)}`
        )
      }
    }

    if (transactionRows.length) {
      const sourceKey = `transactions_${sp}`
      sources.push(sourceKey)
      setSourceFreshness(sourceKey, transactionRows.map((n) => n.publishedAt ?? n.updatedAt))
      chunks.push(
        `### ${sp} — Transactions (DB news ingest)
${transactionRows
  .map(
    (n) =>
      `- ${n.title}${n.playerName ? ` — ${n.playerName}` : ''}${n.team ? ` (${n.team})` : ''} [${n.source}] ${
        n.publishedAt ? n.publishedAt.toISOString().slice(0, 10) : 'recent'
      }`
  )
  .join('\n')}`
      )
    }

    if (wantsPlayerStats && playerMentions.length > 0) {
      /*
       * 🛑 BOUND EXACTLY, AND NOT AT ALL WHEN THE NAME IS SHARED (2026-10-12). This was `contains`
       * over every mention with ONE shared `take`, so "Michael Carter" pulled RB Michael Carter (TEN)
       * and CB "Michael Carter II" (PHI) into one list as if they were one player, and a mention with
       * a long career crowded the others out of the 10 rows. Now: a row binds only when its
       * normalized name EQUALS the mention's, and each mention gets its own share of the cap.
       *
       * A name held by 2+ Sleeper ids in this sport binds only when the STAT ROWS say whose they
       * are: every row must carry a team, and agree (team via normalizeTeamAbbrev, or position
       * group) with exactly ONE of the namesakes — the same one for every row. Measured that day:
       * DeVonta Smith's 10 stat rows are all WR/PHI (or "Wide Receiver"/"Philadelphia Eagles"),
       * so they bind to the receiver and print as "DeVonta Smith (WR, PHI)". Rows that lack a team,
       * that fit both men, or that split between them are withheld with the reason stated.
       */
      const statCap = args.sport === 'all' ? 6 : 10
      const mentionKeys = [...new Set(playerMentions.map((n) => normalizeMatchName(n)).filter(Boolean))]
      const census = await Promise.resolve()
        .then(() =>
          prisma.sportsPlayer.findMany({
            where: {
              sport: sp,
              sleeperId: { not: null },
              OR: playerMentions.map((name) => ({ name: { startsWith: name, mode: 'insensitive' as const } })),
            },
            select: { source: true, name: true, sleeperId: true, position: true, team: true, fetchedAt: true },
            take: 500,
          }),
        )
        .catch(() => null)
      // One authoritative row per Sleeper id, per mention.
      const namesakesByKey = new Map<string, NamesakeRow[]>()
      if (census) {
        const byKey = new Map<string, typeof census>()
        for (const row of census) {
          const key = normalizeMatchName(row.name)
          if (!mentionKeys.includes(key)) continue
          byKey.set(key, [...(byKey.get(key) ?? []), row])
        }
        for (const [key, rows] of byKey) namesakesByKey.set(key, [...authoritativeRowsBySleeperId(rows).values()])
      }
      const sharedKeys = new Set(mentionKeys.filter((k) => (namesakesByKey.get(k)?.length ?? 0) > 1))
      // No census, no proof: a failed read refuses every mention rather than binding blind.
      const queryKeys = census == null ? [] : mentionKeys
      const queryMentions = playerMentions.filter((n) => queryKeys.includes(normalizeMatchName(n)))
      const boundMentions = queryMentions.filter((n) => !sharedKeys.has(normalizeMatchName(n)))
      const perMention = Math.max(2, Math.floor(statCap / Math.max(1, queryKeys.length)))

      const statCandidates = queryMentions.length
        ? await prisma.playerSeasonStats.findMany({
            where: {
              sport: sp,
              // `startsWith` reaches a suffixed spelling ("X Jr."); normalizeMatchName decides.
              OR: queryMentions.map((name) => ({
                playerName: { startsWith: name, mode: 'insensitive' },
              })),
            },
            orderBy: [{ season: 'desc' }, { updatedAt: 'desc' }],
            take: statCap * 6,
          })
        : []

      const labelByKey = new Map<string, string>()
      const withheldKeys = new Set<string>(census == null ? mentionKeys : [])
      for (const key of sharedKeys) {
        const rows = statCandidates.filter((r) => normalizeMatchName(r.playerName) === key)
        if (rows.length === 0) continue
        const owner = soleNamesakeForStatRows(rows, namesakesByKey.get(key) ?? [])
        if (!owner) {
          withheldKeys.add(key)
          continue
        }
        const team = normalizeTeamAbbrev(owner.team) ?? owner.team
        labelByKey.set(key, `${owner.name} (${[owner.position, team].filter(Boolean).join(', ')})`)
      }

      const takenByKey = new Map<string, number>()
      const playerStatsRows = statCandidates.filter((row) => {
        const key = normalizeMatchName(row.playerName)
        if (!queryKeys.includes(key) || withheldKeys.has(key)) return false
        const taken = takenByKey.get(key) ?? 0
        if (taken >= perMention) return false
        takenByKey.set(key, taken + 1)
        return true
      })
      if (withheldKeys.size > 0) {
        const withheldNames = playerMentions.filter((n) => withheldKeys.has(normalizeMatchName(n)))
        chunks.push(
          `### ${sp} — Player season stats withheld${NL}${withheldNames
            .map((n) =>
              census == null
                ? `- ${n}: could not verify which ${sp} player this is; do not quote stats for this name`
                : `- ${n}: more than one ${sp} player has this name and the stat rows do not say which; ask which team or position before quoting stats`,
            )
            .join(NL)}`,
        )
      }

      // player_season_stats holds NFL only (5,186 rows; zero for any other
      // sport). College season stats live in fantasy_stat_lines — 5,530 NCAAF
      // rows loaded from CFBD — where the player NAME is inside the stats JSON
      // rather than a column, which is why a name query against the first table
      // silently returned nothing for college and Chimmy reported no stats.
      let fallbackStatChunk: string | null = null
      let fallbackStatDates: Array<Date | null> = []
      if (playerStatsRows.length === 0 && boundMentions.length > 0) {
        // The JSON name filter is case-sensitive in Postgres and stored names
        // are Title Case, while mentions arrive as the user typed them.
        // Normalising the whole word — not just its first letter — is what lets
        // an ALL-CAPS "JORDAN BROWN" match the stored "Jordan Brown".
        const titleCase = (value: string) =>
          value
            .toLowerCase()
            .split(' ')
            .map((word) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : word))
            .join(' ')
        const nameFilters = [
          ...new Set(
            // A refused name stays refused here too — this table is no less name-bound.
            boundMentions.flatMap((n) => {
              const title = titleCase(n)
              return title === n ? [n] : [n, title]
            })
          ),
        ]
        const lineRows = await prisma.fantasyStatLine.findMany({
          where: {
            sport: sp,
            OR: nameFilters.map((name) => ({
              stats: { path: ['name'], string_contains: name },
            })),
          },
          orderBy: [{ season: 'desc' }, { week: 'desc' }],
          take: args.sport === 'all' ? 6 : 10,
        }).catch(() => [] as Array<Record<string, unknown>>)

        if (lineRows.length) {
          fallbackStatDates = lineRows.map((r: any) => r.updatedAt ?? r.fetchedAt ?? null)
          fallbackStatChunk = lineRows
            .map((r: any) => {
              const st = (r.stats ?? {}) as Record<string, any>
              const agg = (st.regular_season ?? {}) as Record<string, any>
              const name = st.name ?? st.riPlayerName ?? r.playerId
              const bits: string[] = []
              const push = (label: string, v: unknown) => {
                if (typeof v === 'number') bits.push(`${label}: ${v}`)
              }
              push('G', agg.games_played)
              push('Pts', agg.DK_fantasy_points)
              push('PPG', agg.DK_fantasy_points_per_game)
              push('PassYds', agg['passing.YDS'])
              push('RushYds', agg['rushing.YDS'])
              push('RecYds', agg['receiving.YDS'])
              // The season is stated because these are completed-season
              // aggregates. Without it the model presents last season's
              // production as this year's form.
              return `- ${name}${r.team ? ` (${r.team})` : ''} [${r.season} season totals]${bits.length ? ` · ${bits.join(', ')}` : ''}`
            })
            .join(NL)
        }
      }

      if (fallbackStatChunk) {
        sportReady.hasPlayerStats = true
        const sourceKey = `fantasy_stat_lines_${sp}`
        sources.push(sourceKey)
        setSourceFreshness(sourceKey, fallbackStatDates)
        chunks.push(`### ${sp} — Player season stats (fantasy stat lines)${NL}${fallbackStatChunk}`)
      }

      if (playerStatsRows.length) {
        sportReady.hasPlayerStats = true
        const sourceKey = `player_stats_${sp}`
        sources.push(sourceKey)
        setSourceFreshness(sourceKey, playerStatsRows.map((row) => row.updatedAt))
        chunks.push(
          `### ${sp} — Player season stats (DB)
${playerStatsRows
  .map((row) => {
    const stats = (row.stats ?? {}) as Record<string, unknown>
    const pieces: string[] = []
    const pushMetric = (label: string, key: string) => {
      const value = stats[key]
      if (typeof value === 'number') pieces.push(`${label}: ${value}`)
    }
    pushMetric('Pts', 'DK_fantasy_points')
    pushMetric('PPG', 'DK_fantasy_points_per_game')
    pushMetric('PassYds', 'passing_yards')
    pushMetric('RushYds', 'rushing_yards')
    pushMetric('RecYds', 'receiving_yards')
    pushMetric('Goals', 'goals')
    pushMetric('Assists', 'assists')
    // A shared name that bound is printed with WHICH namesake it is, so the model cannot drop it.
    const label = labelByKey.get(normalizeMatchName(row.playerName))
    const who = label ?? `${row.playerName}${row.team ? ` (${row.team})` : ''}`
    return `- ${who} [${row.season}]${pieces.length ? ` · ${pieces.join(', ')}` : ''}`
  })
  .join('\n')}`
        )
      }
    }

    sportReady.missingData = [
      !sportReady.hasSchedules ? 'schedules' : null,
      !sportReady.hasLiveScores ? 'live scores' : null,
      !sportReady.hasStandings ? 'standings' : null,
      !sportReady.hasInjuries ? 'injuries' : null,
      !sportReady.hasNews ? 'news' : null,
      !sportReady.hasPlayerStats ? 'player stats' : null,
      !sportReady.hasRankings ? 'rankings/projections' : null,
    ].filter((item): item is string => Boolean(item))
  }

  if (args.includeNewsApi !== false && (process.env.NEWS_API_KEY || process.env.NEWSAPI_KEY)) {
    try {
      const primary = args.sport === 'all' ? 'NFL' : args.sport
      const { articles } = await getNewsApiEverythingDbFirst({
        query: SPORT_NEWS_QUERY[primary],
        sport: primary,
        pageSize: args.sport === 'all' ? 8 : 12,
        sortBy: 'publishedAt',
      })
      if (articles.length) {
        sources.push('newsapi_everything')
        setSourceFreshness('newsapi_everything', articles.map((a) => toIso(a.published)))
        chunks.push(
          `### Headlines (NewsAPI — supplemental)\n${articles
            .slice(0, 10)
            .map((a) => `- ${a.title} [${a.source}]`)
            .join('\n')}`
        )
      }
    } catch {
      /* non-fatal */
    }
  }

  if (chunks.length === 0) {
    return {
      text: '',
      sources,
      freshness: {
        overallLastSyncedAt: null,
        perSource: sourceFreshness,
      },
      readiness,
    }
  }

  const readinessLines = Object.entries(readiness).map(([sport, state]) =>
    `- ${sport}: missing ${state.missingData.length ? state.missingData.join(', ') : 'no critical cached categories'}`
  )
  const body = [
    'Use only the facts below when answering; do not invent scores, standings, transactions, schedules, or player statuses.',
    readinessLines.length ? `### Cached data readiness\n${readinessLines.join('\n')}` : '',
    ...chunks,
  ].filter(Boolean).join(
    '\n\n'
  )
  return {
    text: body.length > 8000 ? `${body.slice(0, 8000)}\n…` : body,
    sources,
    freshness: {
      overallLastSyncedAt: maxIso(Object.values(sourceFreshness)),
      perSource: sourceFreshness,
    },
    readiness,
  }
}

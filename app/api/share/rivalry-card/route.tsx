import { resolveViewingRoster } from '@/lib/league/viewerTeams'
import { ImageResponse } from 'next/og'
import { shareFontOptions } from '@/lib/fonts/shareFontOptions'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getLeagueH2H } from '@/lib/league-history/sleeperH2HService'
import { getImportedLeagueH2H } from '@/lib/league-history/importedFactsH2HService'
import { awardView, isAwardKind } from '@/lib/share/weeklyAwardCard'
import { isRecapAwardKind, ordinal, parseRecapAwards, recapSeasonOf, recapWeekOf } from '@/lib/league-chat/recapAwards'
import { isWeeklyRecap } from '@/lib/league-chat/recapShare'
import { getGuillotineEscapesForUser } from '@/lib/share/guillotineEscape'
import { resolveRosterDisplayNames } from '@/lib/guillotine/rosterDisplayNames'
import { getUpsetForCard } from '@/lib/share/weeklyUpset'
import { resolveLeagueMembership } from '@/lib/league-access'
import { getLeagueStandings } from '@/lib/core-app/leagueStandings'
import { standingsCardRows } from '@/lib/share/standingsCard'
import { getSeasonRecap } from '@/lib/season-recap/seasonRecapService'
import { isSeasonRecapCardAward, seasonRecapCardView } from '@/lib/share/seasonRecapCard'
import { chopMarginLine, loadGuillotineChopCard } from '@/lib/share/guillotineChopCard'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { isGuillotineLeague } from '@/lib/guillotine/GuillotineLeagueConfig'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * Shareable rivalry card (1200×630 PNG): all-time record between two managers
 * from the H2H deep sync. Auth-gated generation; shared as an image.
 *
 * `?kind=award&leagueId=…&award=topScore|lowScore|narrowEscape|biggestBlowout` renders a weekly
 * award card from the SAME H2H payload instead (shareable moments, 2026-09-14). Folded in here rather
 * than a new route — see career-card on the route ceiling. Same auth: a signed-in member of the league.
 *
 * `?kind=recap_award&leagueId=…&messageId=…&award=boom|bust|escape|hammer` renders one award from a
 * POSTED weekly recap, read from that chat message (lib/league-chat/recapAwards.ts) and never recomputed,
 * so an old recap's card still shows its own week. League membership is the access check.
 *
 * `?kind=escape&leagueId=…&week=N` renders YOUR guillotine escape from week N's chop — only a chop that
 * happened (lib/share/guillotineEscape.ts). Your own roster in the league is the access check.
 *
 * `?kind=upset&leagueId=…&season=…&week=…` renders YOUR upset win that week — only by the odds saved
 * before kickoff (lib/share/weeklyUpset.ts), never recomputed. Your claimed team is the access check.
 *
 * `?kind=standings&leagueId=…` renders the league table as it stands — the top of it, the playoff line,
 * and your row even when it is below the fold (lib/share/standingsCard.ts). League membership
 * (`resolveLeagueMembership`) is the access check: `getLeagueStandings` itself checks nothing.
 *
 * `?kind=season_recap&leagueId=…&season=…&award=champion|mostPointsFor|…&lang=es?` renders the champion
 * or one award from that season's recap (lib/share/seasonRecapCard.ts over lib/season-recap). League
 * membership is the access check, as for the recap page itself; an award the recap does not have is a 404.
 *
 * `?kind=chop&leagueId=…&week=N?` renders a Guilly chop — the latest, or week N's — for the whole league to share:
 * the chopped team(s), the margin ("chopped by 0.4") and the teams left (lib/share/guillotineChopCard.ts). The
 * access check is the Chop page's own (`canAccessLeagueDraft` + a Guilly league), so a private league's card is
 * drawn only for someone who can already see that chop; it carries nothing the Chop page does not show.
 */

function initials(name: string): string {
  return name.trim().slice(0, 2).toUpperCase() || '??'
}

function ManagerBlock({
  name,
  teamName,
  avatar,
  align,
}: {
  name: string
  teamName: string | null
  avatar: string | null
  align: 'flex-start' | 'flex-end'
}) {
  const avatarUrl = avatar ? `https://sleepercdn.com/avatars/${avatar}` : null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: align, flex: 1 }}>
      {avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={avatarUrl} alt="" width={110} height={110} style={{ borderRadius: 110, objectFit: 'cover' }} />
      ) : (
        <div
          style={{
            display: 'flex',
            width: 110,
            height: 110,
            borderRadius: 110,
            background: '#0c3953',
            color: '#d5daff',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 40,
            fontWeight: 700,
          }}
        >
          {initials(name)}
        </div>
      )}
      <div style={{ display: 'flex', fontSize: 34, fontWeight: 800, color: '#f4f9fc', marginTop: 12 }}>
        {name}
      </div>
      {teamName ? <div style={{ display: 'flex', fontSize: 18, color: '#adc2d8' }}>{teamName}</div> : null}
    </div>
  )
}

async function loadMemberLeagueH2H(leagueId: string, userId: string) {
  const league = await prisma.league.findFirst({
    where: {
      id: leagueId,
      OR: [{ userId: userId }, { teams: { some: { claimedByUserId: userId } } }],
    },
    select: { id: true, name: true, platform: true, platformLeagueId: true },
  })
  if (!league) return { league: null, h2h: null }
  // Sleeper leagues use the live chain sync; imported leagues (Yahoo/ESPN/…)
  // use the same aggregation over their persisted matchup facts.
  const h2h =
    league.platform === 'sleeper' && league.platformLeagueId
      ? await getLeagueH2H(league.platformLeagueId)
      : await getImportedLeagueH2H(league.id)
  return { league, h2h }
}

type AwardImageView = {
  leagueName: string
  season: string | null
  week: number | null
  label: string
  name: string
  teamName: string | null
  avatar: string | null
  value: number
  unit: 'pts' | 'margin' | 'places'
  opponentName: string | null
  /** A move award's line under the number: "places up, now 2nd". Null for the other units. */
  movedLine?: string | null
  footnote: string
}

/** The award card's picture. One drawing for both award cards, so they cannot drift apart. */
async function awardImage(v: AwardImageView) {
  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          height: '100%',
          background: '#06111e',
          fontFamily: 'Archivo',
        }}
      >
        <div
          style={{ display: 'flex', height: 8, width: '100%', background: 'linear-gradient(90deg,#65e4fa,#0c3953)' }}
        />
        <div style={{ display: 'flex', flexDirection: 'column', padding: '34px 48px', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', fontSize: 42, fontFamily: 'Anton', fontWeight: 400, color: '#f4f9fc', letterSpacing: 1 }}>
              {v.week ? `WEEK ${v.week} AWARD` : 'WEEKLY AWARD'}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
              <div style={{ display: 'flex', fontSize: 22, fontWeight: 700, color: '#adc2d8' }}>{v.leagueName}</div>
              <div style={{ display: 'flex', fontSize: 17, color: '#adc2d8' }}>{[v.season ? `${v.season} season` : null, v.week ? `week ${v.week}` : null].filter(Boolean).join(' · ')}</div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', marginTop: 40, flex: 1 }}>
            <ManagerBlock name={v.name} teamName={v.teamName} avatar={v.avatar} align="flex-start" />
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', flex: 1.4 }}>
              <div style={{ display: 'flex', fontSize: 30, fontWeight: 800, color: '#65e4fa', letterSpacing: 2 }}>
                {v.label.toUpperCase()}
              </div>
              <div style={{ display: 'flex', fontSize: 110, fontFamily: 'Anton', fontWeight: 400, color: '#f4f9fc', lineHeight: 1 }}>
                {v.unit === 'places' ? String(v.value) : v.value.toFixed(1)}
              </div>
              <div style={{ display: 'flex', fontSize: 22, color: '#adc2d8', marginTop: 8 }}>
                {v.unit === 'pts'
                  ? 'points'
                  : v.unit === 'places'
                    ? (v.movedLine ?? 'places')
                    : v.opponentName
                      ? `point margin over ${v.opponentName}`
                      : 'point margin'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', fontSize: 15, color: '#98b0ca' }}>{v.footnote}</div>
            <div style={{ display: 'flex', fontSize: 18, fontWeight: 800, color: '#adc2d8' }}>
              AllFantasy.ai · a Brown Pig LLC product
            </div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, ...await shareFontOptions() },
  )
}

/** The weekly award card — one superlative from the latest synced week, named from the same payload. */
async function awardCard(req: NextRequest, userId: string) {
  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  const award = req.nextUrl.searchParams?.get('award')?.trim()
  if (!leagueId || !isAwardKind(award)) {
    return NextResponse.json({ error: 'Missing leagueId or a valid award' }, { status: 400 })
  }
  const { league, h2h } = await loadMemberLeagueH2H(leagueId, userId)
  if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })
  const v = h2h ? awardView(h2h, award) : null
  if (!v) return NextResponse.json({ error: 'No such award in the synced history' }, { status: 404 })

  return awardImage({
    leagueName: league.name ?? 'League',
    season: v.season,
    week: v.week,
    label: v.label,
    name: v.name,
    teamName: v.teamName,
    avatar: v.avatar,
    value: v.value,
    unit: v.unit,
    opponentName: v.opponentName,
    footnote: 'Counted from every matchup that week',
  })
}

/**
 * One award from a posted weekly recap, as a card: `?kind=recap_award&leagueId=…&messageId=…&award=<kind>`, where
 * the kind is one of RECAP_AWARD_KINDS (boom, bust, escape, hammer, toughLuck, luckyWin, jump, slide).
 *
 * Drawn from the recap MESSAGE as it was posted (lib/league-chat/recapAwards.ts reads its award lines),
 * never recomputed: the card under a week-3 recap still says week 3 in week 9, and a recap the
 * commissioner edited in review has cards only for the awards they kept. League membership
 * (`resolveLeagueMembership`) is the access check, as for the chat the recap sits in. Only a row that
 * is Chimmy's weekly recap is read; any other message id is a 404.
 */
async function recapAwardCard(req: NextRequest, userId: string) {
  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  const messageId = req.nextUrl.searchParams?.get('messageId')?.trim()
  const award = req.nextUrl.searchParams?.get('award')?.trim()
  if (!leagueId || !messageId || !isRecapAwardKind(award)) {
    return NextResponse.json({ error: 'Missing leagueId, messageId or a valid award' }, { status: 400 })
  }
  const membership = await resolveLeagueMembership(leagueId, userId)
  if (!membership.ok) return NextResponse.json({ error: 'Not a member of this league' }, { status: membership.status })
  const [row, league] = await Promise.all([
    prisma.leagueChatMessage
      .findFirst({ where: { id: messageId, leagueId, isPrivate: false }, select: { message: true, metadata: true } })
      .catch(() => null),
    prisma.league.findUnique({ where: { id: leagueId }, select: { name: true } }).catch(() => null),
  ])
  const meta = row?.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>) : null
  const found = row && isWeeklyRecap(meta) && !meta?.deletedAt ? parseRecapAwards(row.message).find((a) => a.kind === award) : undefined
  if (!found) return NextResponse.json({ error: 'No such award in that recap' }, { status: 404 })
  return awardImage({
    leagueName: league?.name ?? 'League',
    season: recapSeasonOf(meta),
    week: recapWeekOf(meta),
    label: found.label,
    name: found.name,
    teamName: null,
    avatar: null,
    value: found.value,
    unit: found.unit,
    opponentName: found.opponent,
    movedLine:
      found.unit === 'places'
        ? `${found.value === 1 ? 'place' : 'places'} ${found.kind === 'slide' ? 'down' : 'up'}${found.toRank ? `, now ${ordinal(found.toRank)}` : ''}`
        : null,
    footnote: 'From the weekly recap in your league chat',
  })
}

/** The guillotine escape card — your survival of one week's chop, from the chop log and that week's scores. */
async function escapeCard(req: NextRequest, userId: string) {
  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  const week = Number(req.nextUrl.searchParams?.get('week'))
  if (!leagueId || !Number.isInteger(week) || week < 1) {
    return NextResponse.json({ error: 'Missing leagueId or a valid week' }, { status: 400 })
  }
  // Your own roster in the league is both the access check and whose escape this is.
  const [league, roster] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { name: true } }),
    resolveViewingRoster(leagueId, userId, null, { allowCoOwner: false }).then((v) => (v ? { id: v.rosterId } : null)),
  ])
  if (!league || !roster) return NextResponse.json({ error: 'League not found' }, { status: 404 })
  const escape = (await getGuillotineEscapesForUser(leagueId, userId)).find((e) => e.weekOrPeriod === week)
  if (!escape) return NextResponse.json({ error: 'No escape of yours from that chop' }, { status: 404 })
  // Never an email: the league-scoped resolver or a plain fallback.
  const teamName = (await resolveRosterDisplayNames(leagueId, [roster.id])).get(roster.id) ?? 'Your team'

  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          height: '100%',
          background: '#06111e',
          fontFamily: 'Archivo',
        }}
      >
        <div
          style={{ display: 'flex', height: 8, width: '100%', background: 'linear-gradient(90deg,#34d399,#1e6cff)' }}
        />
        <div style={{ display: 'flex', flexDirection: 'column', padding: '34px 48px', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', fontSize: 42, fontFamily: 'Anton', fontWeight: 400, color: '#f4f9fc', letterSpacing: 1 }}>
              SURVIVED THE CHOP
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
              <div style={{ display: 'flex', fontSize: 22, fontWeight: 700, color: '#adc2d8' }}>{league.name ?? 'Guilly League'}</div>
              <div style={{ display: 'flex', fontSize: 17, color: '#adc2d8' }}>{`Week ${escape.weekOrPeriod} chop`}</div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', marginTop: 40, flex: 1 }}>
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
              <div style={{ display: 'flex', fontSize: 40, fontWeight: 800, color: '#f4f9fc' }}>{teamName}</div>
              <div style={{ display: 'flex', fontSize: 22, color: '#adc2d8', marginTop: 10 }}>
                {`${escape.myPoints.toFixed(1)} vs ${escape.chopLine.toFixed(1)}, the highest score chopped`}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', flex: 1 }}>
              <div style={{ display: 'flex', fontSize: 110, fontFamily: 'Anton', fontWeight: 400, color: '#34d399', lineHeight: 1 }}>
                {escape.margin === 0 ? 'TIE' : `+${escape.margin.toFixed(1)}`}
              </div>
              <div style={{ display: 'flex', fontSize: 22, color: '#adc2d8', marginTop: 8 }}>
                {escape.margin === 0 ? 'survived on the tiebreaker' : 'points above the chop'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', fontSize: 15, color: '#98b0ca' }}>From the league&apos;s own chop log</div>
            <div style={{ display: 'flex', fontSize: 18, fontWeight: 800, color: '#adc2d8' }}>
              AllFantasy.ai · a Brown Pig LLC product
            </div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, ...await shareFontOptions() },
  )
}

/** The weekly upset card — your win as the underdog, by the odds saved before kickoff. */
async function upsetCard(req: NextRequest, userId: string) {
  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  const season = Number(req.nextUrl.searchParams?.get('season'))
  const week = Number(req.nextUrl.searchParams?.get('week'))
  if (!leagueId || !Number.isInteger(season) || season < 2000 || !Number.isInteger(week) || week < 1) {
    return NextResponse.json({ error: 'Missing leagueId, or a valid season and week' }, { status: 400 })
  }
  // Your claimed team in the league is both the access check and whose upset this is.
  const upset = await getUpsetForCard(userId, leagueId, season, week)
  if (!upset) return NextResponse.json({ error: 'No upset of yours that week' }, { status: 404 })

  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          height: '100%',
          background: '#06111e',
          fontFamily: 'Archivo',
        }}
      >
        <div
          style={{ display: 'flex', height: 8, width: '100%', background: 'linear-gradient(90deg,#f59e0b,#1e6cff)' }}
        />
        <div style={{ display: 'flex', flexDirection: 'column', padding: '34px 48px', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', fontSize: 42, fontFamily: 'Anton', fontWeight: 400, color: '#f4f9fc', letterSpacing: 1 }}>
              UPSET WIN
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
              <div style={{ display: 'flex', fontSize: 22, fontWeight: 700, color: '#adc2d8' }}>{upset.leagueName}</div>
              <div style={{ display: 'flex', fontSize: 17, color: '#adc2d8' }}>{`${upset.season} · Week ${upset.week}`}</div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', marginTop: 40, flex: 1 }}>
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
              <div style={{ display: 'flex', fontSize: 40, fontWeight: 800, color: '#f4f9fc' }}>{upset.teamName}</div>
              <div style={{ display: 'flex', fontSize: 26, color: '#adc2d8', marginTop: 10 }}>
                {`Won ${upset.pointsFor.toFixed(1)}–${upset.pointsAgainst.toFixed(1)}${upset.opponentName ? ` over ${upset.opponentName}` : ''}`}
              </div>
              <div style={{ display: 'flex', fontSize: 20, color: '#adc2d8', marginTop: 8 }}>
                {`Projected ${upset.projectedPoints.toFixed(1)} vs ${upset.opponentProjectedPoints.toFixed(1)}`}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', flex: 1 }}>
              <div style={{ display: 'flex', fontSize: 110, fontFamily: 'Anton', fontWeight: 400, color: '#f59e0b', lineHeight: 1 }}>
                {upset.winChance}
              </div>
              <div style={{ display: 'flex', fontSize: 22, color: '#adc2d8', marginTop: 8 }}>pre-game win chance</div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', fontSize: 15, color: '#98b0ca' }}>
              Odds saved before kickoff, from each team&apos;s own scoring history
            </div>
            <div style={{ display: 'flex', fontSize: 18, fontWeight: 800, color: '#adc2d8' }}>
              AllFantasy.ai · a Brown Pig LLC product
            </div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, ...await shareFontOptions() },
  )
}

async function standingsCard(req: NextRequest, userId: string) {
  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })
  const membership = await resolveLeagueMembership(leagueId, userId)
  if (!membership.ok) return NextResponse.json({ error: 'Not a member of this league' }, { status: membership.status })
  const data = await getLeagueStandings(leagueId, userId).catch(() => null)
  if (!data || !data.available) return NextResponse.json({ error: 'No standings to share yet' }, { status: 404 })
  const card = standingsCardRows(data.board)
  if (!card) return NextResponse.json({ error: 'No standings to share yet' }, { status: 404 })
  const zoneColor: Record<string, string> = {
    bye: '#60a5fa',
    playoff: '#34d399',
    bubble: '#f59e0b',
    out: '#98b0ca',
    eliminated: '#f87171',
  }

  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          height: '100%',
          background: '#06111e',
          fontFamily: 'Archivo',
        }}
      >
        <div style={{ display: 'flex', height: 8, width: '100%', background: 'linear-gradient(90deg,#34d399,#1e6cff)' }} />
        <div style={{ display: 'flex', flexDirection: 'column', padding: '28px 48px', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', fontSize: 40, fontFamily: 'Anton', fontWeight: 400, color: '#f4f9fc', letterSpacing: 1 }}>
              STANDINGS
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
              <div style={{ display: 'flex', fontSize: 22, fontWeight: 700, color: '#adc2d8' }}>{data.league.name}</div>
              <div style={{ display: 'flex', fontSize: 17, color: '#adc2d8' }}>{card.subtitle}</div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', marginTop: 18, flex: 1 }}>
            <div style={{ display: 'flex', fontSize: 15, fontWeight: 800, color: '#98b0ca', letterSpacing: 2, paddingBottom: 6 }}>
              <div style={{ display: 'flex', width: 56 }}>#</div>
              <div style={{ display: 'flex', flex: 1 }}>TEAM</div>
              <div style={{ display: 'flex', width: 120, justifyContent: 'flex-end' }}>{card.hasRecords ? 'W-L' : ''}</div>
              <div style={{ display: 'flex', width: 150, justifyContent: 'flex-end' }}>PF</div>
            </div>
            {card.rows.map((r) =>
              r.kind === 'line' ? (
                <div
                  key="line"
                  style={{ display: 'flex', borderTop: '2px solid #34d399', marginTop: 2, marginBottom: 2, paddingTop: 2, fontSize: 13, fontWeight: 800, color: '#34d399', letterSpacing: 2 }}
                >
                  {r.label}
                </div>
              ) : r.kind === 'gap' ? (
                <div key={`gap-${r.after}`} style={{ display: 'flex', fontSize: 20, color: '#98b0ca', paddingLeft: 17, letterSpacing: 4 }}>
                  {/* Plain dots: no font ships with these cards, and "⋯" renders as a missing-glyph box. */}
                  ...
                </div>
              ) : (
                <div
                  key={r.rosterId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    height: card.rowHeight,
                    fontSize: card.fontSize,
                    color: r.isYou ? '#ffffff' : '#adc2d8',
                    fontWeight: r.isYou ? 900 : 600,
                    background: r.isYou ? 'rgba(30,108,255,0.28)' : 'transparent',
                    borderLeft: `5px solid ${zoneColor[r.zone] ?? '#98b0ca'}`,
                    paddingLeft: 12,
                  }}
                >
                  <div style={{ display: 'flex', width: 44 }}>{r.seed}</div>
                  <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>{r.isYou ? `${r.name}  · YOU` : r.name}</div>
                  <div style={{ display: 'flex', width: 120, justifyContent: 'flex-end' }}>{r.record}</div>
                  <div style={{ display: 'flex', width: 150, justifyContent: 'flex-end' }}>{r.pointsFor}</div>
                </div>
              ),
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', fontSize: 15, color: '#98b0ca' }}>{card.footnote}</div>
            <div style={{ display: 'flex', fontSize: 18, fontWeight: 800, color: '#adc2d8' }}>
              AllFantasy.ai · a Brown Pig LLC product
            </div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, ...await shareFontOptions() },
  )
}

async function seasonRecapCard(req: NextRequest, userId: string) {
  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  const season = Number.parseInt(req.nextUrl.searchParams?.get('season')?.trim() ?? '', 10)
  const award = req.nextUrl.searchParams?.get('award')?.trim()
  if (!leagueId || !Number.isFinite(season) || !isSeasonRecapCardAward(award)) {
    return NextResponse.json({ error: 'Missing leagueId, season or a valid award' }, { status: 400 })
  }
  const membership = await resolveLeagueMembership(leagueId, userId)
  if (!membership.ok) return NextResponse.json({ error: 'Not a member of this league' }, { status: membership.status })
  const out = await getSeasonRecap(leagueId, season).catch(() => null)
  const v = out ? seasonRecapCardView(out.recap, award, req.nextUrl.searchParams?.get('lang')) : null
  if (!v) return NextResponse.json({ error: 'No such award in this season recap' }, { status: 404 })
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { name: true } }).catch(() => null)
  const accent = v.champion ? 'linear-gradient(90deg,#f5c542,#65e4fa)' : 'linear-gradient(90deg,#1e6cff,#34d399)'

  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          height: '100%',
          background: '#06111e',
          fontFamily: 'Archivo',
        }}
      >
        <div style={{ display: 'flex', height: 8, width: '100%', background: accent }} />
        <div style={{ display: 'flex', flexDirection: 'column', padding: '34px 48px', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', fontSize: 40, fontFamily: 'Anton', fontWeight: 400, color: v.champion ? '#f5c542' : '#f4f9fc', letterSpacing: 1 }}>
              {v.kicker}
            </div>
            <div style={{ display: 'flex', fontSize: 22, fontWeight: 700, color: '#adc2d8' }}>{league?.name ?? 'League'}</div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', flex: 1 }}>
            <div style={{ display: 'flex', fontSize: v.title.length > 24 ? 64 : 84, fontWeight: 900, color: '#f4f9fc', lineHeight: 1.05 }}>
              {v.title}
            </div>
            {v.value ? (
              <div style={{ display: 'flex', fontSize: 56, fontFamily: 'Anton', fontWeight: 400, color: v.champion ? '#f5c542' : '#34d399', marginTop: 12 }}>
                {v.value}
              </div>
            ) : null}
            {v.detail ? <div style={{ display: 'flex', fontSize: 26, color: '#adc2d8', marginTop: 12 }}>{v.detail}</div> : null}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', fontSize: 15, color: '#98b0ca' }}>{v.footnote}</div>
            <div style={{ display: 'flex', fontSize: 18, fontWeight: 800, color: '#adc2d8' }}>
              AllFantasy.ai · a Brown Pig LLC product
            </div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, ...await shareFontOptions() },
  )
}

/** The Guilly chop card — who was chopped, by how much, and how many are left. */
async function chopCard(req: NextRequest, userId: string) {
  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  const rawWeek = req.nextUrl.searchParams?.get('week')
  const week = rawWeek == null || rawWeek === '' ? null : Number(rawWeek)
  if (!leagueId || (week != null && (!Number.isInteger(week) || week < 1))) {
    return NextResponse.json({ error: 'Missing leagueId or a valid week' }, { status: 400 })
  }
  // The Chop page's access check, exactly (app/api/leagues/[leagueId]/guillotine/summary GET).
  if (!(await canAccessLeagueDraft(leagueId, userId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!(await isGuillotineLeague(leagueId))) return NextResponse.json({ error: 'Not a Guilly league' }, { status: 404 })
  const card = await loadGuillotineChopCard(leagueId, week)
  if (!card) return NextResponse.json({ error: 'No chop to share yet' }, { status: 404 })
  const unit = card.unit === 'period' ? 'Period ending week' : 'Week'

  return new ImageResponse(
    (
      <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', background: '#06111e', fontFamily: 'Archivo' }}>
        <div style={{ display: 'flex', height: 8, width: '100%', background: 'linear-gradient(90deg,#e0402e,#65e4fa)' }} />
        <div style={{ display: 'flex', flexDirection: 'column', padding: '34px 48px', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', fontSize: 42, fontFamily: 'Anton', fontWeight: 400, color: '#f4f9fc', letterSpacing: 1 }}>
              {`${unit.toUpperCase()} ${card.week} CHOP`}
            </div>
            <div style={{ display: 'flex', fontSize: 22, fontWeight: 700, color: '#adc2d8' }}>{card.leagueName}</div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', marginTop: 40, flex: 1 }}>
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1.4 }}>
              {card.choppedNames.slice(0, 4).map((name) => (
                <div key={name} style={{ display: 'flex', fontSize: card.choppedNames.length > 1 ? 40 : 54, fontWeight: 800, color: '#ff9a8a', textDecoration: 'line-through' }}>
                  {name}
                </div>
              ))}
              <div style={{ display: 'flex', fontSize: 28, color: '#e8eaf2', marginTop: 14 }}>{chopMarginLine(card)}</div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', flex: 1 }}>
              <div style={{ display: 'flex', fontSize: 120, fontWeight: 900, color: '#f4f9fc', lineHeight: 1 }}>{String(card.teamsLeft)}</div>
              <div style={{ display: 'flex', fontSize: 22, color: '#adc2d8', marginTop: 8 }}>
                {card.teamsLeft === 1 ? 'team left standing' : 'teams left'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', fontSize: 15, color: '#98b0ca' }}>From the league&apos;s own chop log</div>
            <div style={{ display: 'flex', fontSize: 18, fontWeight: 800, color: '#adc2d8' }}>AllFantasy.ai · a Brown Pig LLC product</div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, ...await shareFontOptions() },
  )
}

export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (req.nextUrl.searchParams?.get('kind')?.trim() === 'award') return awardCard(req, userId)
  if (req.nextUrl.searchParams?.get('kind')?.trim() === 'recap_award') return recapAwardCard(req, userId)
  if (req.nextUrl.searchParams?.get('kind')?.trim() === 'escape') return escapeCard(req, userId)
  if (req.nextUrl.searchParams?.get('kind')?.trim() === 'chop') return chopCard(req, userId)
  if (req.nextUrl.searchParams?.get('kind')?.trim() === 'upset') return upsetCard(req, userId)
  if (req.nextUrl.searchParams?.get('kind')?.trim() === 'standings') return standingsCard(req, userId)
  if (req.nextUrl.searchParams?.get('kind')?.trim() === 'season_recap') return seasonRecapCard(req, userId)

  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  const aId = req.nextUrl.searchParams?.get('a')?.trim()
  const bId = req.nextUrl.searchParams?.get('b')?.trim()
  if (!leagueId || !aId || !bId) {
    return NextResponse.json({ error: 'Missing leagueId, a or b' }, { status: 400 })
  }

  const { league, h2h } = await loadMemberLeagueH2H(leagueId, userId)
  if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })
  const a = h2h?.managers.find((m) => m.ownerId === aId)
  const b = h2h?.managers.find((m) => m.ownerId === bId)
  if (!h2h || !a || !b) {
    return NextResponse.json({ error: 'Managers not found in the synced history' }, { status: 404 })
  }
  const rivalry = a.byOpponent.find((o) => o.opponentOwnerId === bId) ?? null

  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          height: '100%',
          background: '#06111e',
          fontFamily: 'Archivo',
        }}
      >
        <div
          style={{ display: 'flex', height: 8, width: '100%', background: 'linear-gradient(90deg,#65e4fa,#0c3953)' }}
        />
        <div style={{ display: 'flex', flexDirection: 'column', padding: '34px 48px', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div
              style={{
                display: 'flex',
                fontSize: 42,
                fontFamily: 'Anton',
                fontWeight: 400,
                color: '#f4f9fc',
                letterSpacing: 1,
              }}
            >
              RIVALRY RECORD
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
              <div style={{ display: 'flex', fontSize: 22, fontWeight: 700, color: '#adc2d8' }}>{league.name}</div>
              <div style={{ display: 'flex', fontSize: 17, color: '#adc2d8' }}>
                {h2h.seasons.length} seasons · every week synced
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', marginTop: 40, flex: 1 }}>
            <ManagerBlock name={a.name} teamName={a.teamName} avatar={a.avatar} align="flex-start" />
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flex: 1.2 }}>
              <div
                style={{
                  display: 'flex',
                  fontSize: 96,
                  fontFamily: 'Anton',
                  fontWeight: 400,
                  color: '#f4f9fc',
                  lineHeight: 1,
                }}
              >
                {rivalry ? `${rivalry.wins}-${rivalry.losses}${rivalry.ties > 0 ? `-${rivalry.ties}` : ''}` : '0-0'}
              </div>
              {rivalry ? (
                <div style={{ display: 'flex', fontSize: 20, color: '#adc2d8', marginTop: 10 }}>
                  avg margin {rivalry.avgMargin > 0 ? '+' : ''}
                  {rivalry.avgMargin.toFixed(1)} for {a.name}
                </div>
              ) : (
                <div style={{ display: 'flex', fontSize: 20, color: '#adc2d8', marginTop: 10 }}>
                  never met in a synced matchup
                </div>
              )}
              {rivalry?.closest ? (
                <div style={{ display: 'flex', fontSize: 18, color: '#98b0ca', marginTop: 6 }}>
                  closest: {rivalry.closest.season} wk {rivalry.closest.week} ·{' '}
                  {rivalry.closest.margin > 0 ? '+' : ''}
                  {rivalry.closest.margin.toFixed(1)}
                </div>
              ) : null}
            </div>
            <ManagerBlock name={b.name} teamName={b.teamName} avatar={b.avatar} align="flex-end" />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', fontSize: 15, color: '#98b0ca' }}>
              Counted from every matchup ever played in this league
            </div>
            <div style={{ display: 'flex', fontSize: 18, fontWeight: 800, color: '#adc2d8' }}>
              AllFantasy.ai · a Brown Pig LLC product
            </div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, ...await shareFontOptions() },
  )
}

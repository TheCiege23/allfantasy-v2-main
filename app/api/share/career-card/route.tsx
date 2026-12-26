import { ImageResponse } from 'next/og'
import { shareFontOptions } from '@/lib/fonts/shareFontOptions'
import { NextResponse, type NextRequest } from 'next/server'
import { LANG_COOKIE_KEY, resolveLanguage } from '@/lib/i18n/constants'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getCareerCard } from '@/lib/dashboard-intel/careerCardService'
import { getShareCardData } from '@/lib/core-app/shareCard'
import { ShareCard, SHARE_CARD_SIZE } from '@/components/career/ShareCard'
import { getRankCardData } from '@/lib/core-app/rankings'
import { RankShareCard, RANK_CARD_SIZE } from '@/components/core-app/rankings/RankShareCard'
import { getCareerAwardCards } from '@/lib/core-app/careerScreen'
import { findAward } from '@/lib/core-app/careerAwards'
import { AwardCabinetCard, AwardShareCard, AWARD_CARD_SIZE } from '@/components/career/AwardShareCard'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * Shareable Manager Career Card (1200×630 PNG) — the viewer's aggregated
 * Legacy identity. Auth-gated, SELF only; shared as an image, never a URL.
 *
 * ⚠ FIVE CARDS BEHIND ONE ROUTE, AND THE DEFAULT IS UNCHANGED. `?design=13b`
 * returns handoff 13b's 620×780 card; `?design=rank` returns the Rankings card
 * (board, filters and scope from the query, every number recomputed here for
 * the signed-in viewer); `?design=award&award=<key>` returns one career award
 * and `?design=awards` the whole cabinet (both 1080×1080, from the stored career
 * profile); anything else returns the original 1200×630 image. Folded in here rather than given its own route because this
 * repo sits against Vercel's 2048-route ceiling, and because the default output
 * is referenced as an OG image — changing its dimensions or content in place
 * would silently rewrite every link preview already in the wild.
 *
 * ⚠ THE TWO CARDS READ DIFFERENT SERVICES ON PURPOSE. The original is built on
 * `getCareerCard`, which is Sleeper-only and scores trades and drafts. 13b's
 * build rule 2 requires every number to trace to a value shown on 13a, so it
 * reads `getCareerData` — the same source the career page renders. They are not
 * interchangeable and must not be merged into one payload.
 */

function gradeLine(grades: Record<string, number>): string {
  return (['A', 'B', 'C', 'D', 'F'] as const)
    .filter((g) => grades[g] > 0)
    .map((g) => `${grades[g]}×${g}`)
    .join('  ')
}

export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const params = new URL(req.url).searchParams
  // The award and career posters come out in the language of the person opening them.
  const language = resolveLanguage(params.get('lang') ?? req.cookies?.get(LANG_COOKIE_KEY)?.value)

  if (params.get('design') === 'rank') {
    const card = await getRankCardData(userId, Object.fromEntries(params.entries())).catch(() => null)
    if (!card) {
      return NextResponse.json(
        { error: 'No rank to share for this view yet — you need a ranked career with results in it.' },
        { status: 404 },
      )
    }
    return new ImageResponse(<RankShareCard data={card} />, {
      ...await shareFontOptions(),
      width: RANK_CARD_SIZE.width,
      height: RANK_CARD_SIZE.height,
    })
  }

  const design = params.get('design')
  if (design === 'award' || design === 'awards') {
    const cards = await getCareerAwardCards(userId, language).catch(() => null)
    if (!cards || cards.awards.length === 0) {
      return NextResponse.json(
        { error: 'No career award earned yet — awards come from finished seasons.' },
        { status: 404 },
      )
    }
    if (design === 'awards') {
      return new ImageResponse(<AwardCabinetCard data={cards} language={language} />, {
        ...await shareFontOptions(),
        width: AWARD_CARD_SIZE.width,
        height: AWARD_CARD_SIZE.height,
      })
    }
    const award = findAward(cards.awards, params.get('award'))
    if (!award) {
      return NextResponse.json({ error: 'You have not earned that award.' }, { status: 404 })
    }
    return new ImageResponse(<AwardShareCard data={{ handle: cards.handle, award }} language={language} />, {
      ...await shareFontOptions(),
      width: AWARD_CARD_SIZE.width,
      height: AWARD_CARD_SIZE.height,
    })
  }

  if (params.get('design') === '13b') {
    const share = await getShareCardData(userId, language)
    if (!share) {
      return NextResponse.json(
        { error: 'No completed seasons yet — import past seasons to build a career card.' },
        { status: 404 },
      )
    }
    return new ImageResponse(<ShareCard data={share} language={language} />, {
      ...await shareFontOptions(),
      width: SHARE_CARD_SIZE.width,
      height: SHARE_CARD_SIZE.height,
    })
  }

  const card = await getCareerCard(userId)
  if (!card) {
    return NextResponse.json(
      { error: 'No career data yet — import a Sleeper league first.' },
      { status: 404 },
    )
  }
  const avatarUrl = card.avatar ? `https://sleepercdn.com/avatars/${card.avatar}` : null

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
        <div style={{ display: 'flex', height: 8, width: '100%', background: 'linear-gradient(90deg,#65e4fa,#0c3953)' }} />
        <div style={{ display: 'flex', flexDirection: 'column', padding: '34px 48px', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
            {avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarUrl} alt="" width={92} height={92} style={{ borderRadius: 92, objectFit: 'cover' }} />
            ) : (
              <div style={{ display: 'flex', width: 92, height: 92, borderRadius: 92, background: '#0c3953', color: '#d5daff', alignItems: 'center', justifyContent: 'center', fontSize: 34, fontWeight: 700 }}>
                {card.managerName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', fontSize: 23, fontFamily: 'Sedgwick Ave Display', fontWeight: 400, color: '#65e4fa', letterSpacing: 2 }}>
                MANAGER CAREER CARD
              </div>
              <div style={{ display: 'flex', fontSize: 44, fontFamily: 'Anton', fontWeight: 400, color: '#f4f9fc' }}>
                {card.managerName}
              </div>
              <div style={{ display: 'flex', fontSize: 17, color: '#adc2d8' }}>
                {card.leaguesIncluded} leagues · {card.allTime.seasons} seasons synced
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 18, marginTop: 34 }}>
            {[
              { l: 'ALL-TIME RECORD', v: `${card.allTime.wins}-${card.allTime.losses}${card.allTime.ties > 0 ? `-${card.allTime.ties}` : ''}` },
              { l: 'TITLES', v: `${card.allTime.titles}` },
              { l: 'POINTS FOR', v: card.allTime.pointsFor.toLocaleString() },
              { l: 'RECORDS HELD', v: `${card.recordsHeld.length}` },
            ].map((k) => (
              <div key={k.l} style={{ display: 'flex', flexDirection: 'column', flex: 1, background: '#0a1d30', border: '1px solid #0c3953', borderRadius: 16, padding: '18px 22px' }}>
                <div style={{ display: 'flex', fontSize: 40, fontFamily: 'Anton', fontWeight: 400, color: '#f4f9fc' }}>{k.v}</div>
                <div style={{ display: 'flex', fontSize: 13, fontWeight: 700, color: '#98b0ca', letterSpacing: 1, marginTop: 6 }}>{k.l}</div>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 18, marginTop: 18 }}>
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, background: '#0a1d30', border: '1px solid #0c3953', borderRadius: 16, padding: '16px 22px' }}>
              {/*
                * The count excludes trades where nothing has been credited yet, so a manager whose
                * deals are all preseason reads "0 graded" — true, and otherwise inexplicable. Say
                * how many are waiting rather than leaving an empty résumé to look like no trades.
                */}
              <div style={{ display: 'flex', fontSize: 13, fontWeight: 700, color: '#98b0ca', letterSpacing: 1 }}>
                TRADE RÉSUMÉ · {card.trades.graded} graded
                {card.trades.notYetGraded > 0 ? ` · ${card.trades.notYetGraded} too early` : ''}
              </div>
              <div style={{ display: 'flex', fontSize: 24, fontWeight: 800, color: '#adc2d8', marginTop: 6 }}>
                {gradeLine(card.trades.grades) || '—'}
              </div>
              <div style={{ display: 'flex', fontSize: 15, color: card.trades.totalNet >= 0 ? '#3ddc97' : '#ff6b8b', marginTop: 4 }}>
                net {card.trades.totalNet > 0 ? '+' : ''}{card.trades.totalNet.toFixed(0)} pts while assets held
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, background: '#0a1d30', border: '1px solid #0c3953', borderRadius: 16, padding: '16px 22px' }}>
              <div style={{ display: 'flex', fontSize: 13, fontWeight: 700, color: '#98b0ca', letterSpacing: 1 }}>DRAFT RÉSUMÉ · {card.drafts.graded} graded</div>
              <div style={{ display: 'flex', fontSize: 24, fontWeight: 800, color: '#adc2d8', marginTop: 6 }}>
                {gradeLine(card.drafts.grades) || '—'}
              </div>
              <div style={{ display: 'flex', fontSize: 15, color: card.drafts.totalValueOver >= 0 ? '#3ddc97' : '#ff6b8b', marginTop: 4 }}>
                {card.drafts.totalValueOver > 0 ? '+' : ''}{card.drafts.totalValueOver} value over round medians
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}>
            <div style={{ display: 'flex', fontSize: 14, color: '#98b0ca' }}>
              Counted from synced league history, graded trades, and graded drafts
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

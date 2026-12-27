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
import { ManagerCareerCard, MANAGER_CARD_SIZE } from '@/components/career/ManagerCareerCard'
import { managerCareerCardMessages } from '@/lib/core-app/messages/managerCareerCard'
import { messagesFor } from '@/lib/i18n/messages'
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

export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const params = new URL(req.url).searchParams
  // The images and the refusals come out in the language of the person opening them.
  const language = resolveLanguage(params.get('lang') ?? req.cookies?.get(LANG_COOKIE_KEY)?.value)
  const m = messagesFor(managerCareerCardMessages, language)

  if (params.get('design') === 'rank') {
    const card = await getRankCardData(userId, Object.fromEntries(params.entries()), language).catch(() => null)
    if (!card) {
      return NextResponse.json(
        { error: m.noRank },
        { status: 404 },
      )
    }
    return new ImageResponse(<RankShareCard data={card} language={language} />, {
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
        { error: m.noAwards },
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
      return NextResponse.json({ error: m.awardNotEarned }, { status: 404 })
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
        { error: m.noSeasons },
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
      { error: m.noCareer },
      { status: 404 },
    )
  }
  return new ImageResponse(<ManagerCareerCard card={card} language={language} />, {
    width: MANAGER_CARD_SIZE.width,
    height: MANAGER_CARD_SIZE.height,
    ...await shareFontOptions(),
  })
}

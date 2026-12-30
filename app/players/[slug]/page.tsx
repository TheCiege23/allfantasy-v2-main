import type { Metadata } from 'next'
import { shouldIndexPlayerPage } from '@/lib/seo/playerIndexing'
import { notFound, permanentRedirect } from 'next/navigation'
import { getServerSession } from 'next-auth'

import { authOptions } from '@/lib/auth'
import { getDashboardLeagueListForUser } from '@/lib/dashboard/get-dashboard-league-list'
import { getPlayerDetail, resolvePublicPlayer } from '@/lib/core-app/playerFinder'
import { resolveCoreDepth } from '@/lib/core-app/corePaywall'
import { parsePlayerSlug, playerSlug } from '@/lib/core-app/playerSlug'
import { getPublicSiteOrigin } from '@/lib/site-public-origin'
import { getOgImageUrl } from '@/lib/seo/SocialShareMetadataService'
import { MoreAboutPlayer } from '@/components/player-page/MoreAboutPlayer'
import { PlayerAnswerPage } from '@/components/player-page/PlayerAnswerPage'
import { YourLeagues } from '@/components/player-page/YourLeagues'
import { reportLanguage } from '@/lib/league-report/language'
import { buildPlayerMeta, unreadPlayerMeta } from '@/lib/player-page/answer'
import { loadPlayerPage } from '@/lib/player-page/loadPlayerPage'
import { positionWords } from '@/lib/player-page/positions'
import { buildMoreNumbers, buildYourLeagues } from '@/lib/player-page/yourLeagues'
import type { UserLeague } from '@/app/dashboard/types'
import { afIntelligenceFor } from '@/lib/core-app/afIntelligenceWithhold'

/**
 * `/players/{slug}` — the public, indexable Player Finder surface.
 *
 * This is the one screen in the signed-in product that has a reason to exist for
 * someone who is not signed in: a person searching a player's name should land on
 * a real page about that player, not on a login wall. So the page is served to
 * everyone, and the parts that are ABOUT YOUR LEAGUES are the only parts gated.
 *
 * The page opens with the question that person typed ("Is Saquon Barkley playing this week?") as its
 * heading and one plain answer under it (approved 2026-12-29). The answer is built in lib/player-page from
 * what is already in Postgres, and it says "we don't know" rather than guess. Signed in, one line of advice for
 * each of your leagues follows it (lib/player-page/yourLeagues.ts), and a link to the full Player Finder.
 *
 * ⚠ WHAT IS PUBLIC AND WHAT IS NOT, DELIBERATELY:
 *
 *   PUBLIC   name, position, team, number, bio, injury designation, season
 *            statistics, projection and positional rank. All of it is already
 *            public sports data — it is what every other fantasy site indexes,
 *            and none of it belongs to a user.
 *
 *   GATED    which of YOUR leagues roster him, the slot he sits in, per-league
 *            scoring, swap candidates off YOUR bench, and the verdict built on
 *            them. That is private league data and it renders only with a
 *            session, which the loaders enforce by needing a userId at all.
 *
 * ⚠ NOT `force-dynamic`. This is the one surface in the product whose value is
 * being cached and crawled, and the route-level default would make every crawl
 * hit Postgres. It revalidates instead — an injury designation changing an hour
 * late on a public page is not the same class of problem as it changing late on
 * the lineup screen a user is acting from.
 *
 * ⚠ ONE ROUTE, NOT A TREE. The repo sits against Vercel's 2048-route ceiling
 * (scripts/vercel-next-build.cjs), which is why the sport lives inside the slug
 * rather than being a `/players/{sport}/{name}` segment of its own.
 */
export const revalidate = 900

/*
 * Canonical origin from the shared helper, not a literal. Hardcoding the apex
 * here pointed every canonical, OG url and JSON-LD @id at a host that 307s to
 * www — see lib/site-public-origin.ts, which is the single source of truth.
 */
const SITE = getPublicSiteOrigin()

// The repo types route params as a Promise and awaits them: forward-compatible
// with Next 15, and awaiting a non-promise is a no-op on 14.
type Params = { params: Promise<{ slug: string }>; searchParams?: Promise<{ lang?: string | string[] }> }

/** English unless the address or this visitor's saved choice says Spanish. A crawler sends neither. */
async function pageLanguage(searchParams: Params['searchParams']): Promise<'en' | 'es'> {
  const asked = (await searchParams)?.lang
  return reportLanguage(asked).catch(() => 'en' as const)
}

/**
 * Resolve the slug once, shared by generateMetadata and the page body.
 *
 * Next dedupes identical fetches within a render but not identical Prisma calls,
 * so both entry points calling this would otherwise be two round trips per crawl.
 * React.cache is not used here because the player's facts are held for a minute in
 * loadPlayerPage, so the title and the body of one visit share one read of them.
 */
async function resolveIdentity(slug: string) {
  const parts = parsePlayerSlug(slug)
  if (!parts) return null
  return 'source' in parts && parts.source
    ? resolvePublicPlayer(parts.sport, parts.externalId, parts.source)
    : resolvePublicPlayer(parts.sport, parts.sleeperId!)
}

export async function generateMetadata({ params, searchParams }: Params): Promise<Metadata> {
  const { slug } = await params
  const lang = await pageLanguage(searchParams)
  const identity = await resolveIdentity(slug)
  if (!identity) {
    return {
      title: 'Player not found – AllFantasy',
      robots: { index: false, follow: true },
    }
  }

  const page = await loadPlayerPage(identity).catch(() => null)
  const detail = page?.detail
  const player = detail?.player
  const canonicalSlug = playerSlug(identity) ?? slug

  /*
   * The question in the title, the answer in the description, in the words the page itself uses. Built from
   * what we hold: when the injury report could not be read, both say so.
   */
  const { title, description } = page ? buildPlayerMeta(page.facts, lang, new Date()) : unreadPlayerMeta(identity, lang)
  const url = `${SITE}/players/${canonicalSlug}`
  const spanishUrl = `${url}?lang=es`

  /*
   * Work order 2026-12-12 §5.5: a page with no team, no stats and no projection is thin, so it asks
   * not to be indexed (it still renders, and its links still count). Same line the sitemap draws.
   */
  const indexable = shouldIndexPlayerPage({
    detailLoaded: detail != null,
    team: player?.team,
    hasSeasonStats: Boolean(detail?.seasonStats.available && detail.seasonStats.data.length > 0),
    hasProjection: Boolean(detail?.projection.available),
    nothingToSay: page?.nothingToSay,
  })

  return {
    title,
    description,
    alternates: {
      canonical: lang === 'es' ? spanishUrl : url,
      languages: { en: url, es: spanishUrl, 'x-default': url },
    },
    ...(indexable ? {} : { robots: { index: false, follow: true } }),
    /*
     * ⚠ ALWAYS AN IMAGE, BECAUSE DECLARING `openGraph` REPLACES THE PARENT'S.
     * Next does not deep-merge metadata objects, so omitting `images` here left
     * a player with no headshot on file with NO og:image at all rather than
     * inheriting the site default. Most players do have a cutout; the ones that
     * do not were previewing as a bare text card.
     */
    openGraph: {
      type: 'profile',
      url: lang === 'es' ? spanishUrl : url,
      locale: lang === 'es' ? 'es_US' : 'en_US',
      title,
      description,
      siteName: 'AllFantasy',
      images: [{ url: player?.imageUrl || getOgImageUrl(), alt: identity.name }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [player?.imageUrl || getOgImageUrl()],
    },
  }
}

export default async function PublicPlayerPage({ params, searchParams }: Params) {
  const { slug } = await params
  const lang = await pageLanguage(searchParams)
  const identity = await resolveIdentity(slug)
  if (!identity) notFound()

  /*
   * A player whose listed name changed keeps their page: the slug tail is the
   * identity and the head is decoration, so a stale head is a permanent redirect
   * to the current canonical URL rather than a 404. That is what stops an
   * already-indexed link from dying on a name correction, and it collapses the
   * "J. Jefferson" / "Justin Jefferson" variants onto one indexed URL. It is also how the long
   * NBA, NHL and MLB addresses reach the short ones (playerSlug.ts).
   */
  const canonicalSlug = playerSlug(identity)
  if (canonicalSlug && canonicalSlug !== slug.toLowerCase()) {
    permanentRedirect(`/players/${canonicalSlug}${(await searchParams)?.lang === 'es' ? '?lang=es' : ''}`)
  }

  /*
   * The session is OPTIONAL here — this is the only screen in the product where
   * not having one is a supported state rather than a redirect. Signed in, the
   * per-league sections resolve for real; signed out, the loaders are handed no
   * league ids and no user, and report that they cannot cross-reference.
   */
  const session = (await getServerSession(authOptions as never).catch(() => null)) as {
    user?: { id?: string; email?: string | null }
  } | null
  /*
   * ⚠ THE CATCH IS LOAD BEARING ON THIS ROUTE SPECIFICALLY. Everywhere else a
   * failing session read means "send them to /login", which is a fine outcome.
   * Here it must degrade to the signed-out page instead: this is the surface a
   * search engine and a first-time visitor hit, and a 500 on it costs us the
   * page in the index, not just one request.
   */
  const userId = typeof session?.user?.id === 'string' ? session.user.id : null

  let leagueIds: string[] = []
  // A failed read is "we could not read your leagues", never "you have none".
  let leaguesRead = true
  if (userId) {
    const payload = await getDashboardLeagueListForUser(userId).catch(() => null)
    leaguesRead = payload !== null
    const leagues = (payload?.leagues ?? []) as unknown as UserLeague[]
    /*
     * `hasUnifiedRecord: false` rows are AF Legacy board snapshots from the
     * career import, not leagues you play — 543 of them on one production
     * account. Same filter /core and /dashboard apply, for the same reason.
     */
    leagueIds = leagues
      .filter((l) => (l as { hasUnifiedRecord?: boolean }).hasUnifiedRecord !== false)
      .filter((l) => String(l.sport ?? 'NFL').toUpperCase() === identity.sport)
      .map((l) => l.id)
  }

  /*
   * Signed in, this page answers the same per-league questions /core does — so the same player-depth
   * paywall applies, or it would be the free way round the Player Finder's (coreDepthAccess.ts).
   * Signed out there is nothing per-league to lock.
   */
  const playerDepth = userId
    ? await resolveCoreDepth(userId, 'player_depth', { email: session?.user?.email ?? null })
    : null

  const page = await loadPlayerPage(identity).catch(() => null)
  if (!page) notFound()

  // Signed out there is no league to show, so the card below is not read at all.
  // AF Intelligence: AF's own projection only for AF Pro, AF Commissioner and AF Supreme (and signed-in).
  const detail = userId
    ? afIntelligenceFor(
        await getPlayerDetail(identity.playerReference, leagueIds, userId, {
          includeMoves: playerDepth?.unlocked !== false,
        }).catch(() => null),
        await resolveCoreDepth(userId, 'af_intelligence').catch(() => null),
      )
    : null

  const nowIso = new Date().toISOString()
  const { facts } = page
  const mine = userId
    ? buildYourLeagues({ detail: leaguesRead ? detail : null, facts, leagueCount: leagueIds.length, locked: playerDepth?.unlocked === false, nowIso })
    : null
  const more = detail ? buildMoreNumbers(detail, facts, page.season?.season ?? null) : null
  const { bio, player } = page.detail
  const jobTitle = positionWords(facts.sport, facts.position, 'en')?.one ?? player.position
  const path = `/players/${canonicalSlug ?? slug}`

  /*
   * schema.org, emitted as JSON-LD rather than microdata so the markup stays out
   * of the component. `Person` and not `SportsTeam`/`Athlete`: Athlete is not in
   * the schema.org core vocabulary Google validates against, and an invalid type
   * drops the whole block rather than degrading.
   */
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Person',
        '@id': `${SITE}${path}#person`,
        name: player.name,
        url: `${SITE}${path}`,
        ...(player.imageUrl ? { image: player.imageUrl } : {}),
        ...(jobTitle ? { jobTitle } : {}),
        ...(bio.height ? { height: bio.height } : {}),
        ...(bio.weight ? { weight: bio.weight } : {}),
        ...(bio.college ? { alumniOf: { '@type': 'CollegeOrUniversity', name: bio.college } } : {}),
        ...(facts.team ? { memberOf: { '@type': 'SportsTeam', name: facts.team } } : {}),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: SITE },
          { '@type': 'ListItem', position: 2, name: 'Players', item: `${SITE}/players` },
          {
            '@type': 'ListItem',
            position: 3,
            name: player.name,
            item: `${SITE}${path}`,
          },
        ],
      },
    ],
  }

  return (
    <>
      <script
        type="application/ld+json"
        // The payload is built from our own database values, not from request
        // input, and JSON.stringify escapes the string contents.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <PlayerAnswerPage
        page={page}
        lang={lang}
        signedIn={Boolean(userId)}
        path={path}
        nowIso={nowIso}
        leagues={
          mine ? (
            <>
              <YourLeagues view={mine} name={facts.name} team={facts.isTeam} lang={lang} path={lang === 'es' ? `${path}?lang=es` : path} depthAccess={playerDepth} />
              <MoreAboutPlayer more={more} finderHref={mine.finderHref} lang={lang} />
            </>
          ) : null
        }
      />
    </>
  )
}

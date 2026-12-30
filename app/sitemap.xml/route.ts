import { prisma } from '@/lib/prisma'
import { SPORT_SLUGS, TOOL_SLUGS } from '@/lib/seo-landing/config'
import { DISCOVERY_LEAGUES_SLUGS } from '@/lib/seo-landing/discovery-leagues-pages'
import { LEAGUE_TYPE_SLUGS } from '@/lib/seo-landing/league-type-pages'
import { liveArticleWhere } from '@/lib/automated-blog/liveArticles'

function blogIndexUrl(baseUrl: string): string {
  return `<url>
    <loc>${baseUrl}/blog</loc>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>`
}
import { playerSlug } from '@/lib/core-app/playerSlug'
import { getPublicSiteOrigin } from '@/lib/site-public-origin'
import { dailySportSitemapPlayers, withSomethingToSay } from '@/lib/seo/playerSitemap'

/*
 * ⚠ force-dynamic, AND `revalidate` HERE WAS A LIVE BUG. Adding `revalidate`
 * alone made this route STATICALLY PRERENDERED at build time, where Prisma has
 * no database to talk to — so the player query returned nothing, the fail-soft
 * catch below swallowed it, and production served a sitemap with 40 static URLs
 * and ZERO of the 3,242 player pages it was added to publish. It failed exactly
 * as designed: silently, with a valid document.
 *
 * Confirmed on production before changing it: the route answered
 * `X-Vercel-Cache: HIT` even for a URL with a cache-busting query string, which
 * a dynamic route cannot do — it was fully static.
 *
 * Rendering per request restores database access. The CDN cache is kept via the
 * Cache-Control header on the response instead, so a crawl still does not cost a
 * query per bot.
 */
export const dynamic = 'force-dynamic'

/**
 * A sitemap has a hard 50,000-URL / 50MB ceiling per file, and we are nowhere
 * near it — but the player set is the only unbounded block here, so it is capped
 * explicitly rather than left to grow into a silent truncation by Google.
 */
const MAX_PLAYER_URLS = 20000

export async function GET() {
  /*
   * ⚠ THE APEX WAS WRONG, AND IT MADE EVERY URL IN THIS FILE POINT AT A REDIRECT.
   * lib/site-public-origin.ts defines the canonical origin as
   * https://www.allfantasy.ai ("default www", in its own comment), and the apex
   * 307s to it — so all 3,242 player URLs and every static entry here were
   * submitted as redirects. Read from the helper so this file cannot drift from
   * the host the app actually serves and redirects to.
   */
  const baseUrl = getPublicSiteOrigin()

  const staticPages = [
    // `blog` is NOT here: it is listed below only when at least one article is live.
    { path: '', priority: '1.0', changefreq: 'weekly' },
    /*
     * ⚠ ONLY PAGES A LOGGED-OUT CRAWLER CAN READ. Removed 2026-11-14, each measured
     * on production as Googlebot:
     *   app         the signed-in shell ("Your leagues"), not a landing page
     *   bracket     a 307 to /brackets — a sitemap entry that redirects is a wasted crawl
     *   mock-draft  serves the sign-in page with a canonical of /login; the public
     *               mock draft lander is /tools/mock-draft-simulator, listed below
     */
    { path: 'league-health', priority: '0.9', changefreq: 'weekly' },
    { path: 'brackets', priority: '0.9', changefreq: 'weekly' },
    // `world-cup` left 2026-12-17: the page invites people into a tournament that ended in July.
    { path: 'discover/leagues', priority: '0.8', changefreq: 'daily' },
    { path: 'zombie-league', priority: '0.7', changefreq: 'monthly' },
    { path: 'players', priority: '0.7', changefreq: 'daily' },
    { path: 'af-legacy', priority: '0.8', changefreq: 'weekly' },
    { path: 'trade-analyzer', priority: '0.8', changefreq: 'weekly' },
    { path: 'waiver-ai', priority: '0.7', changefreq: 'weekly' },
    { path: 'tools-hub', priority: '0.85', changefreq: 'weekly' },
    { path: 'chimmy', priority: '0.8', changefreq: 'weekly' },
    // zen, meditation, breathing and horoscope are left out on purpose (work order 2026-12-12 §5.2):
    // they dilute the site's fantasy-sports topic. The pages stay live; they are just not listed.
    { path: 'pricing', priority: '0.5', changefreq: 'monthly' },
    { path: 'league-types/faq', priority: '0.7', changefreq: 'monthly' },
    { path: '?lang=es', priority: '0.9', changefreq: 'weekly' },
  ]

  const sportUrls = SPORT_SLUGS.map(
    (slug) => `<url>
    <loc>${baseUrl}/sports/${slug}</loc>
    <changefreq>weekly</changefreq>
    <priority>0.75</priority>
  </url>`
  ).join('\n  ')

  const toolUrls = TOOL_SLUGS.map(
    (slug) => `<url>
    <loc>${baseUrl}/tools/${slug}</loc>
    <changefreq>weekly</changefreq>
    <priority>0.75</priority>
  </url>`
  ).join('\n  ')

  const discoveryLeaguesUrls = DISCOVERY_LEAGUES_SLUGS.map(
    (slug) => `<url>
    <loc>${baseUrl}/${slug}/leagues</loc>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>`
  ).join('\n  ')

  // Format landers: the hub, then one per format. The /demo/formats/* samples are noindex
  // (invented teams) and deliberately stay out.
  const leagueTypeUrls = ['', ...LEAGUE_TYPE_SLUGS.map((s) => `/${s}`)]
    .map(
      (suffix) => `<url>
    <loc>${baseUrl}/league-types${suffix}</loc>
    <changefreq>monthly</changefreq>
    <priority>${suffix ? '0.8' : '0.85'}</priority>
  </url>`
    )
    .join('\n  ')

  /*
   * Blog: the /blog index plus every LIVE article — published, or scheduled and due
   * (lib/automated-blog/liveArticles.ts). A plain `publishStatus: 'published'` filter here left
   * scheduled posts out forever, because nothing ever flips them.
   *
   * ⚠ THE INDEX IS LISTED ONLY WHEN SOMETHING IS LIVE. Production had zero articles (2026-11-15) and
   * this file still submitted /blog at 0.8 — an empty page Google was asked to crawl. app/blog/page
   * applies the same condition to its robots tag. On a query FAILURE the index stays listed, the same
   * fail-open choice that page makes, and the failure is logged rather than swallowed: the old empty
   * `catch {}` is how "zero articles" and "the query broke" looked identical from outside.
   */
  let blogUrls = ''
  try {
    const live = await prisma.blogArticle.findMany({
      where: liveArticleWhere(),
      select: { slug: true, updatedAt: true, publishedAt: true },
    })
    const articleUrls = live.map((a) => {
      // A scheduled post's row is last touched when it was scheduled; it changed when it went live.
      const changed = a.publishedAt && a.publishedAt > a.updatedAt ? a.publishedAt : a.updatedAt
      return `<url>
    <loc>${baseUrl}/blog/${a.slug}</loc>
    <lastmod>${changed.toISOString().slice(0, 10)}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>
  </url>`
    })
    blogUrls = live.length > 0 ? [blogIndexUrl(baseUrl), ...articleUrls].join('\n  ') : ''
  } catch (err) {
    console.error('[sitemap] blog articles query failed; listing /blog without articles:', err instanceof Error ? err.message : err)
    blogUrls = blogIndexUrl(baseUrl)
  }

  /*
   * Public player pages — `/players/{name}-{sport}-{sleeperId}`.
   *
   * ⚠ THE FILTERS ARE THE INDEXING POLICY, NOT A PERFORMANCE TWEAK.
   *
   *   sleeperId NOT NULL   is what makes a player addressable at all: the slug
   *                        is keyed on it, because a name is not a person (two
   *                        different NFL players are called Justin Jefferson)
   *                        and an externalId is a per-source row, not a person.
   *                        See lib/core-app/playerSlug.ts.
   *   team NOT NULL        keeps never-rostered rows out of the index. A page
   *                        about a player with no team, no stats and no injury
   *                        is a thin page, and thousands of them is the classic
   *                        way to get a whole section deprioritised rather than
   *                        just those pages.
   *
   * ⚠ DO NOT ADD `status` HERE. It reads like the missing "is he active" filter
   * and the sources disagree with reality: Ben Roethlisberger, retired since
   * 2022, is `Active` on his sleeper row, while Bo Nix — a starting QB — is
   * `INACT` on rolling_insights and `Questionable` on sleeper. Filtering on it
   * would drop current starters from the index and keep retired players in it.
   *
   * DISTINCT on sleeperId because one athlete has one row per ingest source —
   * Justin Jefferson the WR appears six times across sleeper, thesportsdb,
   * rolling_insights and backfill. Without it the sitemap would submit the same
   * canonical URL six times.
   *
   * That query answers for the NFL. NBA, NHL and MLB players have no Sleeper id worth keying on, so theirs
   * come from the Rolling Insights rows (lib/seo/playerSitemap.ts), which also drops the NFL players whose
   * page could say nothing about them.
   */
  let playerUrls = ''
  try {
    const players = await prisma.sportsPlayer.findMany({
      where: { sleeperId: { not: null }, team: { not: null }, position: { not: null } },
      // DISTINCT per SPORT and id: Sleeper reuses ids across sports, so NFL 1466 (Travis Kelce)
      // and NBA 1466 (JaVale McGee) are two people — `distinct: ['sleeperId']` dropped one of them.
      distinct: ['sport', 'sleeperId'],
      orderBy: [{ sport: 'asc' }, { sleeperId: 'asc' }, { fetchedAt: 'desc' }],
      take: MAX_PLAYER_URLS,
      select: { name: true, sport: true, sleeperId: true, position: true, team: true },
    })

    playerUrls = [...(await withSomethingToSay(players)), ...(await dailySportSitemapPlayers())]
      .map((p) => playerSlug(p))
      .filter((slug): slug is string => Boolean(slug))
      .map(
        (slug) => `<url>
    <loc>${baseUrl}/players/${slug}</loc>
    <changefreq>daily</changefreq>
    <priority>0.7</priority>
  </url>`
      )
      .join('\n  ')
  } catch {
    // A sitemap that omits the player block still validates; one that 500s does
    // not get read at all.
  }

  const staticUrls = staticPages
    .map(
      (p) => `<url>
    <loc>${baseUrl}/${p.path}</loc>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`
    )
    .join('\n  ')

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  ${staticUrls}
  ${sportUrls}
  ${toolUrls}
  ${discoveryLeaguesUrls}
  ${leagueTypeUrls}
  ${blogUrls}
  ${playerUrls}
</urlset>`

  return new Response(sitemap, {
    headers: {
      'Content-Type': 'application/xml',
      /*
       * The caching `revalidate` used to provide, without the build-time
       * prerender that broke it. s-maxage is what Vercel's CDN honours;
       * stale-while-revalidate keeps a crawl fast while a new copy is built.
       */
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  })
}

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { z } from 'zod';
import { buildRateLimit429, consumeRateLimit, getClientIp } from '@/lib/rate-limit';
import { playerSlug } from '@/lib/core-app/playerSlug';
import { asHeadshotUrl } from '@/lib/core-app/playerIdentityCompose';
import { withoutDetectablyWrongHeadshots } from '@/lib/player-assets/playerImageStore';
import { sideOfBall } from '@/lib/player-match/verifiedNameMatch';
import { normalizePlayerName } from '@/lib/team-abbrev';
import { samePersonInAnotherFeed } from '@/lib/landing/rankGuestSuggestions';
import { findKnownPlayers } from '@/lib/player-search/knownPlayers';
import { knownPlaceOf, knownPlayersWhere } from '@/lib/player-search/matchKnownPlayers';

const querySchema = z.object({
  q: z.string().min(2),
  // Bounded deliberately: an unbounded `limit` lets a single request drain the
  // ~95k-row catalog, which would make any request-count limit below meaningless.
  // Real callers ask for 8; 50 leaves headroom.
  limit: z.coerce.number().int().min(1).max(50).default(10),
  sport: z.string().trim().optional(),
});

const NON_NFL_SPORTS = ['NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'];

export async function GET(req: Request) {
  // Unauthenticated catalog search over ~95k rows, driven by 250ms-debounced
  // autocomplete. `includeIpInKey` is load-bearing: without it the key collapses to
  // `players:search:user:anonymous` — a single window shared by the whole
  // deployment, which reads as a per-IP limit but self-DoSes every user at once.
  const rl = consumeRateLimit({
    scope: 'players',
    action: 'search',
    ip: getClientIp(req),
    includeIpInKey: true,
    maxRequests: 30,
    windowMs: 60_000,
  });
  if (!rl.success) {
    return NextResponse.json(
      buildRateLimit429({ message: 'Search cooldown active. Please slow down.', rl }),
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  const { searchParams } = new URL(req.url);
  const parsed = querySchema.safeParse(Object.fromEntries(searchParams));

  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid query' }, { status: 400 });
  }

  const { q, limit, sport } = parsed.data;
  const sportUpper = sport?.toUpperCase();

  // The sport's best players with a name like this, by id. The read below is alphabetical and stops early, so on
  // its own "curry" never reached Stephen Curry (2027-01-01).
  const known = findKnownPlayers(q, sportUpper ?? null, limit).then(async (players) => ({
    players,
    rows: players.length ? ((await (prisma as any).sportsPlayer.findMany({ where: knownPlayersWhere(players), select: SEARCH_SELECT })) as SearchRow[]) : [],
  })).catch(() => ({ players: [], rows: [] as SearchRow[] }));

  const byName = (prisma as any).sportsPlayer.findMany({
    where: {
      ...(sportUpper ? { sport: sportUpper } : {}),
      // NFL pages use Sleeper ids. Other sports use source-qualified external ids.
      ...(sportUpper === 'NFL' ? { sleeperId: { not: null } } :
        !sportUpper ? { AND: [{ OR: [
          { sport: 'NFL', sleeperId: { not: null } },
          { sport: { in: NON_NFL_SPORTS } },
        ] }] } : {}),
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { position: { contains: q, mode: 'insensitive' } },
      ],
    },
    select: SEARCH_SELECT,
    // Over-fetch: one person is stored once PER PROVIDER (Sleeper, Rolling Insights,
    // TheSportsDB…), so `limit` rows can be as few as limit/3 people. See collapse below.
    take: Math.min(limit * PROVIDER_ROWS_PER_PERSON, 200),
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  }) as Promise<SearchRow[]>;
  const [stars, named] = await Promise.all([known, byName]);
  const starIds = new Set(stars.rows.map((r) => r.id));
  const found = [...stars.rows, ...named.filter((r) => !starIds.has(r.id))];
  // `asHeadshotUrl` checks only the shape; the image cron's unvetted copies in this column can be
  // another person's photo, and those are served as no image.
  const players: SearchRow[] = await withoutDetectablyWrongHeadshots(found);

  const people = collapseSamePerson(
    players.map((p: SearchRow) => ({
      ...p,
      // 959 NFL rows carry a bare filename, not a URL; a `src` of that 404s
      // against the current route. Null is the honest value for those.
      imageUrl: asHeadshotUrl(p.imageUrl),
    }))
  );
  const withSlug = starsFirst(people, (p) => knownPlaceOf(stars.players, p))
    .map((p) => ({ ...p, slug: playerSlug(p) }))
    // Belt-and-suspenders: the where-clause already requires sleeperId, but
    // playerSlug also refuses an unknown sport or an unkebabable name — a hit
    // this endpoint cannot address is dropped rather than sent to the client.
    .filter((p) => p.slug !== null)
    .slice(0, limit);

  return NextResponse.json(withSlug);
}

const PROVIDER_ROWS_PER_PERSON = 4;

// `externalId` is what the Player Finder's links are keyed on (sport-qualified,
// see lib/core-app/playerRef.ts); additive, every earlier caller ignores it.
const SEARCH_SELECT = { id: true, externalId: true, source: true, name: true, sport: true, position: true, team: true, imageUrl: true, sleeperId: true, age: true, number: true, college: true } as const;

type SearchRow = {
  id: string;
  externalId: string;
  source?: string | null;
  name: string;
  sport: string;
  position: string | null;
  team: string | null;
  imageUrl: string | null;
  sleeperId: string | null;
  age: number | null;
  number: number | null;
  college: string | null;
  /** One of his sport's best players. Set only on those, so a screen that sorts the list again can keep them on top. */
  known?: true;
};

/**
 * The sport's best players on top, best first, then everyone else in name order. A star's rows from other feeds are
 * the same man, so they only fill in what his own row lacks.
 */
function starsFirst(people: SearchRow[], placeOf: (p: SearchRow) => number): SearchRow[] {
  const stars = people
    .map((p) => ({ place: placeOf(p), row: { ...p, known: true as const } }))
    .filter((s) => s.place >= 0)
    .sort((a, b) => a.place - b.place)
    .map((s) => s.row);
  const rest: SearchRow[] = [];
  for (const p of people) {
    if (placeOf(p) >= 0) continue;
    const star = stars.find((s) => samePersonInAnotherFeed(s, p));
    if (!star) rest.push(p);
    else for (const field of FILLABLE) if (star[field] == null) (star as Record<string, unknown>)[field] = p[field];
  }
  return [...stars, ...rest];
}

const FILLABLE = ['position', 'team', 'imageUrl', 'age', 'number', 'college'] as const;

/**
 * One result per person. `SportsPlayer` holds a row per provider, so "Caleb Williams"
 * came back three times — `sleeper:11560`, RI `8390`, `tsdb_34249077` — all carrying
 * sleeperId 11560 and all linking to the same /players page.
 *
 * Keyed on (sport, sleeperId), a PROVIDER-NATIVE id, never on name alone: same-name NFL rows
 * can be different people (see the PlayerIdentityMap duplicate notes), and sleeperId
 * is only unique within a sport. Nothing is merged in the database; this only stops
 * one person rendering as several clickable results.
 *
 * The row with a real headshot represents the group (first in name order otherwise);
 * its empty fields are filled from the other rows.
 */
function collapseSamePerson(rows: SearchRow[]): SearchRow[] {
  const groups = new Map<string, SearchRow[]>();
  const loose: SearchRow[] = [];
  for (const row of rows) {
    if (row.sport === 'NFL' && !row.sleeperId) {
      loose.push(row);
      continue;
    }
    // A college defender can hold a CFBD row and a Rolling Insights row ("DL" and "DE"): same name,
    // same school and both defenders is one man (lib/ncaaf/collegeDefenders.ts).
    const collegeDefender = row.sport === 'NCAAF' && !!row.team && sideOfBall(row.position) === 'D';
    const key = row.sport === 'NFL'
      ? `${row.sport}|${row.sleeperId}`
      : collegeDefender ? `${row.sport}|D|${normalizePlayerName(row.name)}|${row.team!.trim().toUpperCase()}`
      : `${row.sport}|${row.source ?? ''}|${row.externalId}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  const collapsed: SearchRow[] = [];
  for (const group of groups.values()) {
    const lead = group.find((r) => r.imageUrl) ?? group[0]!;
    const merged = { ...lead };
    for (const field of FILLABLE) {
      if (merged[field] != null) continue;
      const donor = group.find((r) => r[field] != null);
      if (donor) (merged as Record<string, unknown>)[field] = donor[field];
    }
    collapsed.push(merged);
  }

  // Map iteration keeps first-seen order, which is the query's name order.
  return [...collapsed, ...loose];
}

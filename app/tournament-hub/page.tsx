import Link from 'next/link'
import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { loginUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import { prisma } from '@/lib/prisma'
import { resolveServerRenderPreferences } from '@/lib/preferences/ServerRenderPreferenceResolver'
import './[tournamentId]/tournament-hub.css'

/**
 * A commissioner's tournaments.
 *
 * 🛑 THE HUB HAD NO FRONT DOOR. `/tournament-hub/[id]` needs an id nobody has
 * memorised, so every screen behind it was reachable only by typing a URL — a
 * built feature nobody can find is not a shipped feature.
 *
 * ⚠ A STATIC INDEX BESIDE `[tournamentId]`, which Next.js resolves first, so
 * this renders instead of looking for a tournament with an empty id.
 */
export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Tournaments — AllFantasy',
  robots: { index: false, follow: false },
}

export default async function TournamentHubIndex() {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) redirect(loginUrlWithIntent('/tournament-hub'))
  const { language } = await resolveServerRenderPreferences()
  const es = language === 'es'

  /*
   * ⚠ ZOMBIE UNIVERSES ARE LISTED HERE TOO, AND THEY ARE NOT MERGED IN.
   * A universe is already a group-of-leagues with its own commissioner and its
   * own hub at `/app/zombie-universe/[id]` — the thing a commissioner lacked was
   * one place that knows about ALL the multi-league things they run. Rebuilding
   * Zombie's screen inside this one would be a rewrite; listing it is a link.
   */
  const universes = await prisma.zombieUniverse
    .findMany({
      where: { commissionedByUserId: userId },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        name: true,
        sport: true,
        status: true,
        _count: { select: { leagues: true } },
      },
    })
    .catch(() => [])

  const tournaments = await prisma.tournamentShell.findMany({
    where: { OR: [{ commissionerId: userId }, { status: { in: ['blueprint', 'rules_published'] }, grants: { some: { userId } } }] },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      name: true,
      sport: true,
      status: true,
      currentRoundNumber: true,
      maxParticipants: true,
      _count: { select: { tournamentLeagues: true } },
    },
  })

  /*
   * The plan screen (`/tournament/create`) builds the older tournament record,
   * which lives in a different table from the grouped-leagues one above. Left
   * out, a commissioner creates a tournament and this page says "Nothing here
   * yet". A failed read lists none rather than breaking the page.
   */
  const builtTournaments = await prisma.legacyTournament
    .findMany({
      where: { creatorId: userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        sport: true,
        status: true,
        _count: { select: { leagues: true, conferences: true } },
      },
    })
    .catch(() => [])

  const joined = await prisma.tournamentParticipant.findMany({ where: { userId, status: { in: ['registered', 'waitlisted'] }, tournament: { status: 'rules_published' } }, select: { status: true, tournament: { select: { id: true, name: true, sport: true } } } })

  return (
    <main className="af-th">
      {/* This route renders outside the app shell's nav, so it carries its own
          mark — and the two screens below it both link back here. No back link:
          this IS the place those links point at. */}
      <div className="af-th-topbar">
        <Link href="/core" className="af-th-brand-word">{es ? 'Volver a inicio' : 'Back home'}</Link>
        <div className="af-th-brand">
          <span className="af-th-brand-mark" aria-hidden="true">
            AF
          </span>
          <span className="af-th-brand-word">ALLFANTASY</span>
        </div>
      </div>

      <header className="af-th-head">
        <div className="af-th-identity">
          <span className="af-th-icon">
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0V4z" />
              <path d="M7 5H4a2 2 0 002 4M17 5h3a2 2 0 01-2 4" />
            </svg>
          </span>
          <div>
            <h1 className="af-th-title">{es ? 'Tus torneos' : 'Your tournaments'}</h1>
            <p className="af-th-sub">{es ? 'Abre un torneo para ver tus inscripciones o administrarlo.' : 'Open a tournament to see your entry or manage its leagues.'}</p>
          </div>
        </div>
        <div className="af-th-actions">
          <Link href="/tournament/create" className="af-th-copy">{es ? 'Planear torneo' : 'Plan tournament'}</Link>
          <Link href="/tournament-hub/new" className="af-th-copy">
            {es ? 'Conectar ligas importadas' : 'Connect imported leagues'}
          </Link>
        </div>
      </header>

      {joined.length > 0 ? (
        <section aria-labelledby="tournament-entries">
          <h2 id="tournament-entries" className="af-th-league-name">{es ? 'Tus inscripciones' : 'Your entries'}</h2>
          {joined.map(({ tournament, status }) => (
            <Link key={tournament.id} href={`/tournament-entry/${tournament.id}`} className="af-th-league af-th-card">
              <h3 className="af-th-league-name">{tournament.name}</h3>
              <p className="af-th-pick-meta">{tournament.sport} · {status === 'waitlisted' ? (es ? 'En lista de espera' : 'Waitlisted') : (es ? 'Inscrito' : 'Registered')}</p>
            </Link>
          ))}
        </section>
      ) : null}

      {tournaments.length === 0 && builtTournaments.length === 0 && universes.length === 0 && joined.length === 0 ? (
        <section className="af-th-league">
          <h2 className="af-th-league-name">{es ? 'Aún no tienes torneos' : 'You don’t have any tournaments yet'}</h2>
          <p className="af-th-note">{es ? 'Planea un torneo nuevo o conecta las ligas que ya importaste.' : 'Plan a new tournament or connect leagues you’ve already imported.'}</p>
        </section>
      ) : null}

      {tournaments.length > 0 ? <h2 className="af-th-league-name">{es ? 'Torneos que administras' : 'Tournaments you manage'}</h2> : null}
      {tournaments.map((t) => (
        <Link key={t.id} href={`/tournament-hub/${t.id}`} className="af-th-league af-th-card">
          <h2 className="af-th-league-name">
            {t.name}
          </h2>
          <p className="af-th-pick-meta">
            {['blueprint', 'rules_published'].includes(t.status) ? <>{t.sport} · {t.status === 'rules_published' ? (es ? 'Reglas publicadas' : 'Rules published') : (es ? 'En planificación' : 'Planning')} · {t.maxParticipants} {es ? 'participantes' : 'entrants'}</> : <>{t.sport} · {es ? 'Ronda' : 'Round'} {t.currentRoundNumber || 1} · {t._count.tournamentLeagues} {es ? 'ligas' : 'leagues'}</>}
          </p>
        </Link>
      ))}

      {builtTournaments.map((t) => (
        <Link
          key={t.id}
          href={`/tournament/${t.id}`}
          className="af-th-league af-th-card"
          data-testid="tournament-hub-built-tournament"
        >
          <h2 className="af-th-league-name">
            {t.name}
            <span className="af-th-linknote">{t.status}</span>
          </h2>
          <p className="af-th-pick-meta">
            {t.sport} · {t._count.conferences}{' '}
            {t._count.conferences === 1 ? 'conference' : 'conferences'} · {t._count.leagues}{' '}
            {t._count.leagues === 1 ? 'league' : 'leagues'}
          </p>
        </Link>
      ))}

      {universes.length > 0 ? (
        <>
          <h2 className="af-th-league-name">{es ? 'Universos Zombi' : 'Zombie universes'}</h2>
          {universes.map((u) => (
            <Link key={u.id} href={`/app/zombie-universe/${u.id}`} className="af-th-league af-th-card">
              <h2 className="af-th-league-name">
                {u.name}
                <span className="af-th-linknote">{u.status}</span>
              </h2>
              <p className="af-th-pick-meta">
                {u.sport} · {u._count.leagues} {u._count.leagues === 1 ? 'league' : 'leagues'}
              </p>
            </Link>
          ))}
        </>
      ) : null}
    </main>
  )
}

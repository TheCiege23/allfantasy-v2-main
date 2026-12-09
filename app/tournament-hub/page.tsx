import Link from 'next/link'
import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { loginUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import { prisma } from '@/lib/prisma'
import { resolveServerRenderPreferences } from '@/lib/preferences/ServerRenderPreferenceResolver'
import '@/components/core-app/af-core.css'
import '@/components/tournament/tournament-page.css'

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
    <main className="af-core af-tournament-page">
      <div className="af-tournament-content">
        <Link href="/core" className="af-tournament-back">
          <span aria-hidden="true">‹</span> {es ? 'Inicio' : 'Dashboard'}
        </Link>
        <header className="af-tournament-heading">
          <div>
            <h1 className="af-tournament-title">{es ? 'Tus torneos' : 'Your tournaments'}</h1>
            <p className="af-tournament-subtitle">{es ? 'Abre un torneo para ver tu equipo o gestionar sus ligas.' : 'Open a tournament to see your team or manage its leagues.'}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/tournament/create" className="af-tournament-action af-tournament-action--primary">{es ? 'Crear torneo' : 'Create tournament'}</Link>
            <Link href="/tournament-hub/new" className="af-tournament-action">
              {es ? 'Conectar ligas importadas' : 'Connect imported leagues'}
            </Link>
          </div>
        </header>

        {joined.length > 0 ? (
          <section aria-labelledby="tournament-entries">
            <h2 id="tournament-entries" className="af-tournament-list-title">{es ? 'Tus inscripciones' : 'Your entries'}</h2>
            <div className="af-tournament-list">
              {joined.map(({ tournament, status }) => (
                <Link key={tournament.id} href={`/tournament-entry/${tournament.id}`} className="af-tournament-panel af-tournament-row">
                  <h3>{tournament.name}</h3>
                  <p className="m-0">{tournament.sport} · {status === 'waitlisted' ? (es ? 'En lista de espera' : 'Waitlisted') : (es ? 'Inscrito' : 'Registered')}</p>
                </Link>
              ))}
            </div>
          </section>
        ) : null}

        {tournaments.length === 0 && builtTournaments.length === 0 && universes.length === 0 && joined.length === 0 ? (
          <section className="af-tournament-panel p-4">
            <h2>{es ? 'Aún no tienes torneos' : 'You don’t have any tournaments yet'}</h2>
            <p className="af-tournament-subtitle">{es ? 'Planea un torneo nuevo o conecta las ligas que ya importaste.' : 'Plan a new tournament or connect leagues you’ve already imported.'}</p>
          </section>
        ) : null}

        {tournaments.length + builtTournaments.length > 0 && (
          <section aria-labelledby="managed-tournaments">
            <h2 id="managed-tournaments" className="af-tournament-list-title">{es ? 'Torneos que administras' : 'Tournaments you manage'}</h2>
            <div className="af-tournament-list">
              {tournaments.map((t) => (
                <Link key={t.id} href={`/tournament-hub/${t.id}`} className="af-tournament-panel af-tournament-row">
                  <h3>
                    {t.name}
                  </h3>
                  <p className="m-0">
                    {['blueprint', 'rules_published'].includes(t.status) ? <>{t.sport} · {t.status === 'rules_published' ? (es ? 'Reglas publicadas' : 'Rules published') : (es ? 'En planificación' : 'Planning')} · {t.maxParticipants} {es ? 'participantes' : 'entrants'}</> : <>{t.sport} · {es ? 'Ronda' : 'Round'} {t.currentRoundNumber || 1} · {t._count.tournamentLeagues} {es ? 'ligas' : 'leagues'}</>}
                  </p>
                </Link>
              ))}

              {builtTournaments.map((t) => (
                <Link
                  key={t.id}
                  href={`/tournament/${t.id}`}
                  className="af-tournament-panel af-tournament-row"
                  data-testid="tournament-hub-built-tournament"
                >
                  <h3>
                    {t.name}
                    <span className="ml-2 text-xs font-normal text-[var(--muted)]">{t.status}</span>
                  </h3>
                  <p className="m-0">
                    {t.sport} · {t._count.conferences}{' '}
                    {t._count.conferences === 1 ? 'conference' : 'conferences'} · {t._count.leagues}{' '}
                    {t._count.leagues === 1 ? 'league' : 'leagues'}
                  </p>
                </Link>
              ))}
            </div>
          </section>
        )}

        {universes.length > 0 ? (
          <section aria-labelledby="zombie-universes">
            <h2 id="zombie-universes" className="af-tournament-list-title">{es ? 'Universos Zombi' : 'Zombie universes'}</h2>
            <div className="af-tournament-list">
              {universes.map((u) => (
                <Link key={u.id} href={`/app/zombie-universe/${u.id}`} className="af-tournament-panel af-tournament-row">
                  <h3>
                    {u.name}
                    <span className="ml-2 text-xs font-normal text-[var(--muted)]">{u.status}</span>
                  </h3>
                  <p className="m-0">
                    {u.sport} · {u._count.leagues} {u._count.leagues === 1 ? 'league' : 'leagues'}
                  </p>
                </Link>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </main>
  )
}

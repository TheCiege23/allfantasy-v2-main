import Link from 'next/link'
import { ChevronRight, Download, Plus, Trophy } from 'lucide-react'
import { redirect } from 'next/navigation'
import { getTournamentWorkspaceSession, TournamentWorkspace } from '@/components/tournament/TournamentWorkspace'
import { loginUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import { prisma } from '@/lib/prisma'
import { resolveServerRenderPreferences } from '@/lib/preferences/ServerRenderPreferenceResolver'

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
  const session = await getTournamentWorkspaceSession()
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
    <TournamentWorkspace viewer={{ ...session?.user, id: userId }}>
      <div className="af-tourney-stack">
        <header className="af-tourney-head">
          <div>
            <h1>{es ? 'Tus torneos' : 'Your tournaments'}</h1>
            <p className="af-tourney-copy">{es ? 'Abre un torneo para ver tus inscripciones o administrarlo.' : 'Open a tournament to manage its leagues or check your entry.'}</p>
          </div>
          <Link href="/tournament/create" className="af-btn"><Plus size={16} aria-hidden />{es ? 'Planear torneo' : 'Plan tournament'}</Link>
        </header>

        <section aria-labelledby="tournament-managed">
          <div className="af-tourney-section-head">
            <h2 id="tournament-managed" className="af-tourney-section-title">{es ? 'Torneos que administras' : 'Tournaments you manage'}</h2>
            <Link href="/tournament-hub/new" className="af-tourney-link"><Download size={15} aria-hidden />{es ? 'Conectar ligas importadas' : 'Connect imported leagues'}</Link>
          </div>
          <div className="af-card af-tourney-list">
            {tournaments.map(t => <TournamentIndexRow key={t.id} href={`/tournament-hub/${t.id}`} name={t.name}
              description={['blueprint', 'rules_published'].includes(t.status)
                ? `${t.sport} · ${t.status === 'rules_published' ? (es ? 'Reglas publicadas' : 'Rules published') : (es ? 'En planificación' : 'Planning')} · ${t.maxParticipants} ${es ? 'participantes' : 'entrants'}`
                : `${t.sport} · ${es ? 'Ronda' : 'Round'} ${t.currentRoundNumber || 1} · ${t._count.tournamentLeagues} ${es ? 'ligas' : 'leagues'}`} />)}
            {builtTournaments.map(t => <TournamentIndexRow key={t.id} href={`/tournament/${t.id}`} name={t.name}
              testId="tournament-hub-built-tournament"
              description={`${t.sport} · ${t._count.conferences} ${es ? 'conferencias' : 'conferences'} · ${t._count.leagues} ${es ? 'ligas' : 'leagues'} · ${t.status}`} />)}
            {tournaments.length === 0 && builtTournaments.length === 0 && <p className="af-tourney-panel af-tourney-copy">
              {es ? 'Planea un torneo nuevo o conecta las ligas que ya importaste.' : 'Plan a new tournament or connect leagues you’ve already imported.'}
            </p>}
          </div>
        </section>

        {joined.length > 0 && <section aria-labelledby="tournament-entries">
          <div className="af-tourney-section-head"><h2 id="tournament-entries" className="af-tourney-section-title">{es ? 'Tus inscripciones' : 'Your entries'}</h2></div>
          <div className="af-card af-tourney-list">
            {joined.map(({ tournament, status }) => <TournamentIndexRow key={tournament.id} href={`/tournament-entry/${tournament.id}`} name={tournament.name}
              description={`${tournament.sport} · ${status === 'waitlisted' ? (es ? 'En lista de espera' : 'Waitlisted') : (es ? 'Inscrito' : 'Registered')}`} />)}
          </div>
        </section>}

        {universes.length > 0 && <section aria-labelledby="tournament-universes">
          <div className="af-tourney-section-head"><h2 id="tournament-universes" className="af-tourney-section-title">{es ? 'Universos Zombi' : 'Zombie universes'}</h2></div>
          <div className="af-card af-tourney-list">
            {universes.map(u => <TournamentIndexRow key={u.id} href={`/app/zombie-universe/${u.id}`} name={u.name}
              description={`${u.sport} · ${u._count.leagues} ${es ? 'ligas' : 'leagues'} · ${u.status}`} />)}
          </div>
        </section>}
      </div>
    </TournamentWorkspace>
  )
}

function TournamentIndexRow({ href, name, description, testId }: { href: string; name: string; description: string; testId?: string }) {
  return (
    <Link href={href} className="af-tourney-list-row" data-testid={testId}>
      <span className="af-tourney-mark"><Trophy size={17} aria-hidden /></span>
      <span><strong>{name}</strong><span className="af-tourney-copy">{description}</span></span>
      <ChevronRight className="af-tourney-arrow" size={17} aria-hidden />
    </Link>
  )
}

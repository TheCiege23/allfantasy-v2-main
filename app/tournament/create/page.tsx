import { redirect } from 'next/navigation'
import { getTournamentWorkspaceSession, TournamentWorkspace } from '@/components/tournament/TournamentWorkspace'
import { loginUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import { TournamentPlanFlow } from '@/components/tournament/divisions/TournamentPlanFlow'

export default async function TournamentCreatePage() {
  const session = await getTournamentWorkspaceSession()
  if (!session?.user?.id) redirect(loginUrlWithIntent('/tournament/create'))
  return <TournamentWorkspace viewer={session.user}><TournamentPlanFlow /></TournamentWorkspace>
}

import { redirect } from 'next/navigation'
import nextDynamic from 'next/dynamic'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { sessionKeyMock } from '@/lib/draft/session-key'
import { isRookiesOnlyMockPool } from '@/lib/mock-draft-engine/mockPoolType'

// This file is a Server Component, so `ssr: false` isn't allowed here — plain
// dynamic() still splits the framer-motion-heavy draft room (via DraftShell)
// into its own chunk instead of the main page bundle.
const DraftRoom = nextDynamic(() => import('../../components/DraftRoom').then((m) => m.DraftRoom))

export const dynamic = 'force-dynamic'

export default async function MockDraftByDraftIdPage(props: { params: Promise<{ draftId: string }> }) {
  const params = await props.params
  const session = (await getServerSession(authOptions as never)) as {
    user?: { id?: string; name?: string | null }
  } | null
  if (!session?.user?.id) {
    redirect('/login?callbackUrl=/dashboard')
  }

  const room = await prisma.mockDraftRoom.findUnique({
    where: { id: params.draftId },
    select: { id: true, inviteCode: true, createdById: true, sport: true, playerPool: true },
  })
  if (!room) {
    redirect('/core')
  }

  return (
    <DraftRoom
      mode="mock"
      sport={room.sport}
      rookiePool={isRookiesOnlyMockPool(room.playerPool)}
      sessionId={sessionKeyMock(room.id)}
      roomId={room.id}
      leagueId={null}
      userId={session.user.id}
      userName={session.user.name ?? 'Manager'}
      inviteCode={room.inviteCode}
      isCommissioner={room.createdById === session.user.id}
    />
  )
}

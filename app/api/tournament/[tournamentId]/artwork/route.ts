import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { isAllowedProfileImageType, MAX_PROFILE_IMAGE_BYTES, persistProfileImageBytes } from '@/lib/avatar/ProfileImageUploadStorageService'
import { loadSeasonBlueprint } from '@/lib/tournament/seasonBlueprintStore'
import { isHostedTournamentArtworkUrl } from '@/lib/tournament/seasonArtwork'

export const runtime = 'nodejs'

export async function POST(request: Request, context: { params: Promise<{ tournamentId: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: 'Sign in to upload tournament artwork.' }, { status: 401 })
  const { tournamentId } = await context.params
  const plan = await loadSeasonBlueprint(tournamentId, session.user.id)
  if (!plan?.isOwner) return NextResponse.json({ error: 'Tournament not found.' }, { status: 404 })
  if (plan.publication || !plan.canEditSettings) {
    return NextResponse.json({ error: 'Artwork is frozen with the published tournament rules.' }, { status: 409 })
  }

  const form = await request.formData().catch(() => null)
  const file = form?.get('file')
  if (!file || typeof file === 'string' || !isAllowedProfileImageType(file.type) || !file.size || file.size > MAX_PROFILE_IMAGE_BYTES) {
    return NextResponse.json({ error: 'Choose a JPG, PNG, GIF or WebP image within the upload size limit.' }, { status: 400 })
  }

  try {
    const { url } = await persistProfileImageBytes({
      bytes: new Uint8Array(await file.arrayBuffer()), mimeType: file.type, keyPrefix: 'tournament-artwork',
    })
    if (!isHostedTournamentArtworkUrl(url)) throw new Error('Unexpected storage destination')
    return NextResponse.json({ url })
  } catch {
    return NextResponse.json({ error: 'Artwork storage is temporarily unavailable. Try again or choose an archive emblem.' }, { status: 503 })
  }
}

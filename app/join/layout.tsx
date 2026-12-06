import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { LANG_COOKIE_KEY, resolveLanguage } from '@/lib/i18n/constants'
import { buildSeoMeta } from '@/lib/seo/meta'
import { AndroidInviteAppPrompt } from '@/components/league-join/AndroidInviteAppPrompt'
import { IosInviteAppPrompt } from '@/components/league-join/IosInviteAppPrompt'

export const dynamic = 'force-dynamic'

/*
 * A pasted invite link unfurls as an AllFantasy invite (owner, 2026-12-01: invites looked "nothing AF specific"),
 * not the site's generic preview. Not indexed: an invite page is for the person it was sent to.
 */
export async function generateMetadata(): Promise<Metadata> {
  const es = resolveLanguage((await cookies()).get(LANG_COOKIE_KEY)?.value) === 'es'
  return buildSeoMeta({
    title: es ? 'Te invitaron a una liga de AllFantasy' : 'You’re invited to an AllFantasy league',
    description: es ? 'Consulta la liga, el draft y los equipos disponibles para unirte en AllFantasy.'
      : 'Tap to see the league, the draft and the open teams, then join on AllFantasy.',
    canonicalPath: '/join',
    imagePath: '/og-image.jpg',
    noIndex: true,
  })
}

export default function JoinLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <>
      {children}
      {/* Android browsers only: open this invite in the app, or get it on Google Play. */}
      <AndroidInviteAppPrompt />
      {/* iPhone browsers only: join here, then get the app on the App Store. */}
      <IosInviteAppPrompt />
    </>
  )
}

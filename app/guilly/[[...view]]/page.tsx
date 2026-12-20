import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'

/**
 * 🛑 /guilly IS RETIRED (2026-12-20). It was a second, older Guilly: an NBA-only setup page and a hub that nothing
 * in the app linked to, reachable only by typing the address, and showing a league differently from its own page.
 * There is one Guilly now. An old link still lands somewhere real:
 *   /guilly, /guilly/setup   the create-league wizard, which offers Guilly for every sport
 *   /guilly/<leagueId>       that league's own page
 */
export const metadata: Metadata = { title: 'Guilly | AllFantasy' }

export default async function GuillyPage({ params }: { params: Promise<{ view?: string[] }> }) {
  const { view = [] } = await params
  if (view.length === 0 || (view.length === 1 && view[0] === 'setup')) redirect('/create-league')
  if (view.length === 1) redirect(`/league/${encodeURIComponent(view[0])}`)
  notFound()
}

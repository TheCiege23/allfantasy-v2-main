import { notFound } from 'next/navigation'
import { RedraftDemoClient } from '@/components/demo-league/redraft/RedraftDemoClient'
import { parseRedraftDemoScreen } from '@/lib/demo-league/redraft/redraftDemoScreens'

/**
 * /demo/redraft/<screen> — the new redraft screens on sample data, for visitors with no account. No session, no
 * database: the screens' own API calls are answered in the browser (components/demo-league/redraft/redraftDemoFetch.ts).
 */
export default async function RedraftDemoPage(props: {
  params: Promise<{ screen?: string[] }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const { screen } = await props.params
  if ((screen?.length ?? 0) > 1) notFound()
  const id = parseRedraftDemoScreen(screen?.[0])
  if (!id) notFound()
  const sp = (await props.searchParams) ?? {}
  return <RedraftDemoClient screen={id} auction={id === 'draft-room' && sp.type === 'auction'} />
}

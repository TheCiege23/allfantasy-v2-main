import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { SaveLeagueReport } from '@/components/league-report/SaveLeagueReport'
import { signupUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import { saveMessages } from '@/lib/i18n/league-report-copy'
import { getHomeInitialSession } from '@/lib/landing/get-home-initial-session'
import { reportLanguage } from '@/lib/league-report/language'
import { readSaveIntent, savePath } from '@/lib/league-report/saveLink'

export const dynamic = 'force-dynamic'

type Props = { searchParams?: Promise<Record<string, string | string[] | undefined>> }

/** Where sign-up returns to: brings the report's league into the account. See `SaveLeagueReport`. */
export async function generateMetadata(props: Props): Promise<Metadata> {
  const query = (await props.searchParams) ?? {}
  const m = saveMessages(readSaveIntent(query)?.then ?? 'league', await reportLanguage(query.lang))
  return { title: `${m.savingTitle} | AllFantasy`, robots: { index: false, follow: false } }
}

export default async function SaveLeagueReportPage(props: Props) {
  const query = (await props.searchParams) ?? {}
  const lang = await reportLanguage(query.lang)
  const intent = readSaveIntent(query)
  // A link that lost its league has nothing to save: back to the start.
  if (!intent) redirect(lang === 'es' ? '/league-health?lang=es' : '/league-health')

  const user = (await getHomeInitialSession())?.user as { id?: string; email?: string | null } | undefined
  if (!user?.id) redirect(signupUrlWithIntent(savePath(intent, lang)))
  return <SaveLeagueReport intent={intent} lang={lang} email={user.email ?? null} />
}

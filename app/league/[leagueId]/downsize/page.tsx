'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useMessages } from '@/components/i18n/useMessages'
import { removeTeamsGuideMessages } from '@/lib/core-app/messages/removeTeamsGuide'

type LeagueHost = { hosted: boolean; dynasty: boolean; platform: string | null }

/** The old downsizing tool could erase rosters; its address now says where teams are removed. */
export default function RemoveTeamsGuidePage() {
  const { leagueId = '' } = useParams<{ leagueId: string }>() ?? {}
  const m = useMessages(removeTeamsGuideMessages)
  const [host, setHost] = useState<LeagueHost | null>(null)
  const [failed, setFailed] = useState(false)
  const league = `/league/${encodeURIComponent(leagueId)}`

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/downsize`, { cache: 'no-store' })
      if (!res.ok) throw new Error(String(res.status))
      setHost((await res.json()) as LeagueHost)
    } catch {
      setFailed(true)
    }
  }, [leagueId])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <main className="mx-auto max-w-xl px-4 py-10 text-white" data-testid="remove-teams-guide">
      <h1 className="text-xl font-semibold">{m.title}</h1>
      <div className="mt-4 rounded-2xl border border-white/10 bg-[#0a1328] p-5 text-sm leading-6 text-white/80">
        {failed ? (
          <>
            <p role="alert">{m.failed}</p>
            <button type="button" onClick={() => void load()} className="mt-4 inline-flex min-h-[44px] items-center rounded-xl border border-white/20 px-4 font-semibold text-white hover:bg-white/10">
              {m.retry}
            </button>
          </>
        ) : !host ? (
          <p>{m.loading}</p>
        ) : host.hosted ? (
          <>
            <p>{host.dynasty ? m.hosted : m.hostedOther}</p>
            {host.dynasty ? <p className="mt-2 text-white/70">{m.hostedWhen}</p> : null}
            <Link href={`${league}?view=settings&settingsPanel=general`} className="mt-4 inline-flex min-h-[44px] items-center rounded-xl bg-cyan-700 px-4 font-semibold text-white hover:bg-cyan-600" data-testid="remove-teams-open-settings">
              {m.openSettings}
            </Link>
          </>
        ) : (
          <p>{m.imported(host.platform)}</p>
        )}
      </div>
      <Link href={league} className="mt-3 inline-flex min-h-[44px] items-center text-sm text-cyan-300 hover:underline">
        {m.back}
      </Link>
    </main>
  )
}

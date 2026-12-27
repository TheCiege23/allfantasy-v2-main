'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ImportVerifyGate } from '@/components/core-app/import/ImportVerifyGate'
import { markOnce, track } from '@/lib/analytics/dataLayer'
import { saveMessages } from '@/lib/i18n/league-report-copy'
import { discoverProviderLeagues, submitImportCreation } from '@/lib/league-import/LeagueCreationImportSubmissionService'
import {
  forgetSavePress,
  reportPath,
  savedLeaguePath,
  savePath,
  savePressRemembered,
  type SaveIntent,
} from '@/lib/league-report/saveLink'
import { sharedReportPath } from '@/lib/league-report/sharedLink'
import { ReportShell } from './ReportShell'

type Step =
  | { k: 'starting' }
  /** Opened from a link rather than from this browser's own button: ask before doing anything. */
  | { k: 'confirm' }
  | { k: 'saving' }
  | { k: 'saved'; path: string }
  | { k: 'verify' }
  | { k: 'age' }
  /** The username belongs to another AllFantasy account. */
  | { k: 'taken' }
  /** They deleted this league from AllFantasy before; bringing it back is their call. */
  | { k: 'deleted' }
  | { k: 'failed'; message: string }

/**
 * The step after sign-up: brings the league from the report into the new account, with nothing typed again.
 *
 * It is the ordinary Sleeper import, run by the same two calls the import screen makes: discovery links
 * the username to the account, then the commit brings the league in. So the same gates apply (a confirmed
 * email or phone, 18+), and each one is answered here instead of on another screen.
 */
export function SaveLeagueReport({ intent, lang, email }: { intent: SaveIntent; lang: 'en' | 'es'; email: string | null }) {
  const m = useMemo(() => saveMessages(intent.then, lang), [intent.then, lang])
  const router = useRouter()
  const [step, setStep] = useState<Step>({ k: 'starting' })
  const running = useRef(false)
  const { username, leagueId } = intent

  const save = useCallback(
    async (bringBackDeleted = false) => {
      if (running.current) return
      running.current = true
      // The verify card stays up while it retries, so "sent to …" is not lost if they were too quick.
      setStep((now) => (now.k === 'verify' ? now : { k: 'saving' }))
      try {
        setStep(await bringLeagueIn(intent, bringBackDeleted, m.busyImport))
      } finally {
        running.current = false
      }
    },
    [intent, m],
  )

  useEffect(() => {
    if (savePressRemembered(leagueId)) void save()
    else setStep({ k: 'confirm' })
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const savedPath = step.k === 'saved' ? step.path : null
  useEffect(() => {
    if (!savedPath) return
    forgetSavePress()
    router.replace(savedPath)
  }, [savedPath, router])

  const [checking, setChecking] = useState(false)
  const resume = async () => {
    setChecking(true)
    await save()
    setChecking(false)
  }

  const here = savePath(intent, lang)
  // Somebody claiming a team goes back to the link they were sent, not to the commissioner's report.
  const cameFrom = intent.then === 'team' ? sharedReportPath(leagueId, lang) : reportPath(intent, lang)
  const backToReport = (
    <Link className="af-btn af-btn--ghost af-lr-secondary" href={cameFrom}>
      {m.backToReport}
    </Link>
  )

  return (
    <ReportShell lang={lang} signedIn m={m}>
      <section className="af-lr-saving" data-step={step.k} data-testid="league-report-saving">
        {step.k === 'starting' || step.k === 'saving' ? (
          <div role="status" aria-busy="true">
            <h1 className="af-lr-title af-lr-title--step">{m.savingTitle}</h1>
            <p className="af-lr-lead">{m.savingBody}</p>
            <div className="af-lr-progress" aria-hidden />
          </div>
        ) : null}

        {step.k === 'saved' ? (
          <div role="status">
            <h1 className="af-lr-title af-lr-title--step">{m.savedTitle}</h1>
            <p className="af-lr-lead">{m.savedBody}</p>
            <Link className="af-btn af-lr-primary" href={step.path}>
              {m.openLeague}
            </Link>
          </div>
        ) : null}

        {step.k === 'confirm' ? (
          <>
            <h1 className="af-lr-title af-lr-title--step">{m.confirmTitle}</h1>
            <p className="af-lr-lead">{m.confirmBody(username)}</p>
            <button type="button" className="af-btn af-lr-primary" onClick={() => void save()}>
              {m.confirmCta}
            </button>
            {backToReport}
          </>
        ) : null}

        {step.k === 'verify' ? (
          <ImportVerifyGate
            email={email}
            returnTo={here}
            // Looking up the username is the first call, so it is the one refused. Carrying on by itself
            // is right here: they already asked for this league.
            step="discover"
            autoResume
            resuming={checking}
            onResume={() => void resume()}
            title={m.verifyTitle}
            resumeNote={m.verifyResume}
          />
        ) : null}

        {step.k === 'age' ? (
          <>
            <h1 className="af-lr-title af-lr-title--step">{m.ageTitle}</h1>
            <p className="af-lr-lead">{m.ageBody}</p>
            <a className="af-btn af-lr-primary" href={`/verify?error=AGE_REQUIRED&returnTo=${encodeURIComponent(here)}`}>
              {m.ageCta}
            </a>
          </>
        ) : null}

        {step.k === 'taken' ? (
          <>
            <h1 className="af-lr-title af-lr-title--step">{m.handleTakenTitle}</h1>
            <p className="af-lr-lead" role="alert">
              {m.handleTaken(username)}
            </p>
            <Link
              className="af-btn af-lr-primary"
              href={intent.then === 'team' ? cameFrom : lang === 'es' ? '/league-health?lang=es' : '/league-health'}
            >
              {m.tryAnother}
            </Link>
          </>
        ) : null}

        {step.k === 'deleted' ? (
          <>
            <h1 className="af-lr-title af-lr-title--step">{m.deletedTitle}</h1>
            <p className="af-lr-lead">{m.deletedBody}</p>
            <button type="button" className="af-btn af-lr-primary" onClick={() => void save(true)}>
              {m.deletedCta}
            </button>
            {backToReport}
          </>
        ) : null}

        {step.k === 'failed' ? (
          <>
            <h1 className="af-lr-title af-lr-title--step">{m.saveFailedTitle}</h1>
            <p className="af-lr-lead" role="alert">
              {step.message}
            </p>
            <button type="button" className="af-btn af-lr-primary" onClick={() => void save()}>
              {m.retry}
            </button>
            <Link
              className="af-btn af-btn--ghost af-lr-secondary"
              href={`/import?${new URLSearchParams({ provider: 'sleeper', username, leagueId })}`}
            >
              {m.useImport}
            </Link>
          </>
        ) : null}
      </section>
    </ReportShell>
  )
}

/** Links the username, brings the league in, and says which screen that leads to. */
async function bringLeagueIn(intent: SaveIntent, bringBackDeleted: boolean, busyMessage: string): Promise<Step> {
  const found = await discoverProviderLeagues('sleeper', intent.username, { sport: 'nfl' })
  if (!found.ok) return refused(found, busyMessage)
  if ((found.data as { handleLinkedElsewhere?: boolean } | undefined)?.handleLinkedElsewhere) return { k: 'taken' }

  const res = await submitImportCreation('sleeper', intent.leagueId, '', undefined, {
    confirmReimportOfDeleted: bringBackDeleted,
  })
  if (!res.ok) return refused(res, busyMessage)

  const data = res.data as unknown as { leagueId?: string; league?: { id?: string }; skipped?: boolean } | undefined
  // The ad platforms count a league only when this run wrote one, as the import screen does.
  if (!data?.skipped && !res.existed) {
    track({
      event: 'league_connected',
      platform: 'sleeper',
      sport: 'nfl',
      league_count: 1,
      first_connection: markOnce('league_connected:first'),
    })
  }
  const id = data?.leagueId || data?.league?.id
  return { k: 'saved', path: id ? savedLeaguePath(id, intent) : '/core' }
}

function refused(
  res: { error?: string; code?: string; verificationRequired?: boolean; ageRequired?: boolean },
  busyMessage: string,
): Step {
  if (res.verificationRequired) return { k: 'verify' }
  if (res.ageRequired) return { k: 'age' }
  if (res.code === 'LEAGUE_PREVIOUSLY_DELETED') return { k: 'deleted' }
  // Already in their account: that is what they came here for.
  if (res.code === 'LEAGUE_ALREADY_IMPORTED') return { k: 'saved', path: '/core' }
  if (res.code === 'IMPORT_IN_PROGRESS') return { k: 'failed', message: busyMessage }
  return { k: 'failed', message: res.error ?? '' }
}

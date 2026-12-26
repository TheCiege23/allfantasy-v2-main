'use client'

import { useRef, useState, type FormEvent } from 'react'

import { signupUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import { leagueReportMessages } from '@/lib/i18n/league-report-copy'
import { messagesFor } from '@/lib/i18n/messages'
import { sharedReportMessages } from '@/lib/i18n/shared-report-copy'
import { rememberSavePress, savePath } from '@/lib/league-report/saveLink'
import { normalizeSleeperUsername } from '@/lib/sleeper-check/username'
import { post, sharedFailure } from './requests'

/**
 * "Claim my team" on a shared report: their own Sleeper username, checked against this league before
 * anybody is sent to sign up, then the same save step the commissioner's report uses.
 */
export function ClaimTeam({ leagueId, lang, signedIn }: { leagueId: string; lang: 'en' | 'es'; signedIn: boolean }) {
  const m = messagesFor(sharedReportMessages, lang)
  const common = messagesFor(leagueReportMessages, lang)
  const [value, setValue] = useState('')
  const [website, setWebsite] = useState('')
  const [checking, setChecking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const renderedAt = useRef(Date.now())

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (checking) return
    const username = normalizeSleeperUsername(value)
    if (!username) {
      setProblem(common.badUsername)
      return
    }
    setProblem(null)
    setChecking(true)
    const res = await post<{ username: string }>('/api/league-health/claim', {
      leagueId,
      username,
      website,
      form_rendered_at: renderedAt.current,
    })
    if (!res.ok) {
      setChecking(false)
      setProblem(
        res.error === 'NOT_IN_LEAGUE'
          ? m.notInLeague(username)
          : res.error === 'NOT_FOUND'
            ? common.notFound(username)
            : sharedFailure(res.error, common).message,
      )
      return
    }
    rememberSavePress(leagueId)
    const path = savePath({ username: res.body.username, leagueId, then: 'team', runs: false }, lang)
    // Stays on "Checking…" until the next page replaces this one.
    window.location.assign(signedIn ? path : signupUrlWithIntent(path))
  }

  return (
    <aside className="af-lr-save" aria-labelledby="shared-report-claim">
      <h2 id="shared-report-claim">{m.claimTitle}</h2>
      <p>{m.claimBody}</p>
      <form className="af-lr-form" onSubmit={(e) => void submit(e)} noValidate data-testid="shared-report-claim">
        <label className="af-lr-form-label" htmlFor="shared-report-username">
          {m.claimLabel}
        </label>
        <input
          id="shared-report-username"
          className="af-lr-input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={common.usernamePlaceholder}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={41}
          enterKeyHint="go"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? 'shared-report-problem' : undefined}
        />
        {/* Hidden from people, tempting to bots. */}
        <input className="af-lr-hidden" tabIndex={-1} autoComplete="off" aria-hidden name="website" value={website} onChange={(e) => setWebsite(e.target.value)} />
        <button type="submit" className="af-btn af-lr-primary" disabled={checking}>
          {checking ? m.claimChecking : m.claimCta}
        </button>
      </form>
      {problem ? (
        <div className="af-lr-problem" id="shared-report-problem" role="alert">
          <p>{problem}</p>
        </div>
      ) : null}
    </aside>
  )
}

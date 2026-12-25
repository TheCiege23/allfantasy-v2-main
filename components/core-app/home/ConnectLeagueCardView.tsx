import Link from 'next/link'
import {
  CONFIRM_EMAIL_NUDGE,
  SAMPLE_LEAGUE_LINK,
  connectLeagueCopy,
  connectLeagueHref,
  connectLeagueStep,
  type ConnectLeagueFacts,
} from '@/lib/core-app/connectLeague'
import { ResendVerificationButton } from './ResendVerificationButton'

/** What the card shows for a set of facts. Split from `ConnectLeagueCard` so it renders without a database. */
export function ConnectLeagueCardView({ facts }: { facts: ConnectLeagueFacts & { sleeperLinked: boolean } }) {
  const step = connectLeagueStep(facts)
  if (step === 'none') return null
  const copy = connectLeagueCopy(step)

  return (
    <section className="af3a-card af-connect" data-step={step} aria-labelledby="af-connect-title">
      <div className="af-connect-body">
        <p className="af3a-label">GET STARTED</p>
        <h2 id="af-connect-title" className="af-connect-title">
          {copy.title}
        </h2>
        <p className="af-connect-text">{copy.body}</p>
      </div>
      <div className="af-connect-actions">
        <a className="af-connect-go" href={connectLeagueHref({ sleeperLinked: facts.sleeperLinked })}>
          {copy.cta}
        </a>
        {/* Only for someone with no league at all: it shows what connecting one gets them. Quiet on
            purpose — connecting stays the one main action. */}
        {step === 'connect' ? (
          <Link className="af-connect-sample" href={SAMPLE_LEAGUE_LINK.href} prefetch={false}>
            {SAMPLE_LEAGUE_LINK.label}
          </Link>
        ) : null}
      </div>
      {/* Confirming the email no longer gates the import — it is a nudge under the league, not before it. */}
      {facts.verified ? null : (
        <div className="af-connect-confirm" data-kind="confirm-email">
          <p className="af-connect-text">{CONFIRM_EMAIL_NUDGE.body}</p>
          <ResendVerificationButton label={CONFIRM_EMAIL_NUDGE.cta} />
        </div>
      )}
    </section>
  )
}

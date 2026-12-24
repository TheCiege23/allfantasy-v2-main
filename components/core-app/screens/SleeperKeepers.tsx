import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { handoffFor } from '@/lib/core-app/platformLinks'

export function SleeperKeepers({
  leagueId,
  sourceLeagueId,
  deadlineAt,
  language,
}: {
  leagueId: string
  sourceLeagueId: string | null
  deadlineAt: string | null
  language: string
}) {
  const copy = (text: string) => coreUiCopy(text, language)
  const link = handoffFor({ id: leagueId, platform: 'sleeper', sport: null, platformLeagueId: sourceLeagueId }, 'league')
  const deadline = deadlineAt
    ? new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone: 'UTC' }).format(new Date(deadlineAt))
    : null

  return (
    <section className="af-card" data-testid="sleeper-keepers-screen">
      <div className="af-card-body">
        <h1>{copy('Keepers')}</h1>
        <p>{copy('Choose your keepers in Sleeper.')}</p>
        {deadlineAt && deadline ? <p>{copy('Keeper deadline')} <time dateTime={deadlineAt}>{deadline}</time></p> : null}
        {link ? <a className="af-btn af-btn-primary" href={link.href} target="_blank" rel="noopener noreferrer">{copy('Open in Sleeper')}</a> : null}
      </div>
    </section>
  )
}

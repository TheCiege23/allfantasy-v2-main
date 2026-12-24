import Link from 'next/link'
import RemoveLeagueButton from './RemoveLeagueButton'
import type { PastedSyncState } from '@/lib/core-app/leagueSync'
import { connectYahooHref, describeYahooError, pasteYahooLeagueHref } from '@/lib/yahoo/connectYahoo'

/**
 * What a league pasted from Yahoo is, why it stands still, and what brings it to life — the Sync screen's
 * answer in place of a Sync button that could only fail.
 */
export default function PastedYahooLeagueCard({ pasted, league, lastError, pastedAge, yahooError }: {
  pasted: PastedSyncState
  league: { id: string; name: string }
  /** What the last sync ended in, for `refused`. */
  lastError: string | null
  /** "3d ago", or null when the paste did not record when its pages were read. */
  pastedAge: string | null
  /** Why the Yahoo sign-in they have just come back from did not connect. */
  yahooError?: string | null
}) {
  const number = pasted.yahooLeagueId
  const connect = (
    /* A plain link: this route answers with a redirect to Yahoo, which client navigation cannot follow. */
    <a href={connectYahooHref(`/core/sync?league=${encodeURIComponent(league.id)}`)} className="af-btn af-sy-alert-cta">
      Connect Yahoo
    </a>
  )
  const pasteAgain = (
    <Link href={pasteYahooLeagueHref(number)} className="af-btn af-btn--ghost af-sy-alert-cta">
      Paste newer pages
    </Link>
  )
  const { title, body, actions } =
    pasted.problem === 'other-league'
      ? {
          title: `Yahoo has a different league under number ${number}`,
          body: [
            `Its teams are not the ones pasted here, so nothing was changed. The number in the pasted link was probably mistyped: import the right league from Yahoo, then remove this copy.`,
            'If your league renamed most of its teams since, paste its pages again and sync once more.',
          ],
          actions: (
            <>
              <Link href="/import?provider=yahoo" className="af-btn af-sy-alert-cta">
                Import from Yahoo
              </Link>
              {pasteAgain}
              <RemoveLeagueButton leagueId={league.id} leagueName={league.name} platformLabel="Yahoo" />
            </>
          ),
        }
      : pasted.problem
        ? {
            title: pasted.problem === 'not-found' ? `Yahoo couldn’t find league ${number}` : 'Yahoo didn’t let us read this league',
            body: [
              pasted.problem === 'refused' && lastError
                ? lastError
                : 'The Yahoo account that is connected sees no league with that number. Connect the one you play this league with, or check the number in your league’s address.',
              'Everything pasted here is still as it was.',
            ],
            actions: (
              <>
                {connect}
                {pasteAgain}
              </>
            ),
          }
        : pasted.canSync
          ? {
              title: 'Ready to update itself',
              body: [
                'Yahoo is connected for this league, so its next sync brings in everything since the pages were pasted and keeps it current from then on.',
              ],
              actions: null,
            }
          : {
              title: 'This is a pasted copy',
              body: [
                `It shows what Yahoo’s pages said when they were pasted${pastedAge ? ` ${pastedAge}` : ''}. New scores, trades and lineups do not reach it by themselves.`,
                'Connect Yahoo and it keeps itself up to date from then on. Anyone in the league can, and every team, manager and setting stays where it is.',
              ],
              actions: (
                <>
                  {connect}
                  {pasteAgain}
                </>
              ),
            }

  return (
    <div className="af-sy-alert" data-tone={pasted.problem ? 'warn' : 'info'} data-testid="league-sync-pasted" data-problem={pasted.problem ?? 'none'}>
      <span className="af-label">{title}</span>
      {yahooError ? (
        <p role="alert" className="af-sy-alert-error">
          {/* The code only. The page's address can say anything, so its free text is not repeated here. */}
          {describeYahooError(/^[a-z_]{1,40}$/.test(yahooError) ? yahooError : 'unknown')}
        </p>
      ) : null}
      {body.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {actions ? <div className="af-sy-alert-actions">{actions}</div> : null}
    </div>
  )
}

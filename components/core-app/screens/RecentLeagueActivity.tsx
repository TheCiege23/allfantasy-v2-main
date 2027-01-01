'use client'

import type { LeagueHomeData } from '@/lib/core-app/leagueHome'
import { TradesLater } from '@/components/core-app/TradesLater'

/** "Recent league activity" on the Moves tab. Waivers and roster moves first, trades once they are checked. */
export function RecentLeagueActivity({ leagueId, known, checked }: {
  leagueId: string
  known: LeagueHomeData['buzz']
  checked: LeagueHomeData['buzzWithTrades']
}) {
  return (
    <TradesLater leagueId={leagueId} known={known} checked={checked}>
      {(activity, checking) =>
        activity.available || checking ? (
          <section className="af-tw-panel">
            <h2>Recent league activity</h2>
            {checking ? <p>Checking for recent trades…</p> : activity.available && activity.tradesUnknown ? <p>Recent trades could not be checked just now.</p> : null}
            {activity.available && (
              <ul>
                {activity.data.slice(0, 8).map((item) => (
                  <li key={item.id}>{item.actor} · {item.text}</li>
                ))}
              </ul>
            )}
          </section>
        ) : null
      }
    </TradesLater>
  )
}

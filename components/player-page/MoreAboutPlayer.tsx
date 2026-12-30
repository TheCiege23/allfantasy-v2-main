import Link from 'next/link'

import { messagesFor } from '@/lib/i18n/messages'
import { playerPageMessages } from '@/lib/i18n/player-page-copy'
import type { MoreNumbers } from '@/lib/player-page/yourLeagues'

/**
 * Everything a signed-in visitor may want and most do not: a few more numbers behind one closed fold, and the way to
 * the full Player Finder, which compares players and holds his news and trade value.
 */
export function MoreAboutPlayer({ more, finderHref, lang }: { more: MoreNumbers | null; finderHref: string | null; lang: 'en' | 'es' }) {
  const m = messagesFor(playerPageMessages, lang)
  if (!more && !finderHref) return null
  const lines: Array<[string, string]> = []
  if (more?.rank) lines.push([m.moreRank, m.moreRankOf(more.rank.rank, more.rank.outOf)])
  if (more?.projection) lines.push([m.moreProjection, more.projection])
  if (more && more.plays !== null) lines.push([m.morePlays, `${more.plays}%`])
  if (more && more.age !== null) lines.push([m.moreAge, String(more.age)])
  return (
    <div className="af-pp-card">
      {more ? (
        <details className="af-pp-fold" data-testid="more-numbers">
          <summary>{m.moreTitle}</summary>
          {lines.length > 0 ? (
            <dl className="af-pp-stats">
              {lines.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {more.seasons.map((season) => (
            <section key={season.name}>
              <h3>{m.seasonNamed(season.name)}</h3>
              <dl className="af-pp-stats">
                {season.lines.map((line) => (
                  <div key={line.label}>
                    <dt>{m[line.label] as string}</dt>
                    <dd>{line.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </details>
      ) : null}
      {finderHref ? (
        <Link href={finderHref} className="af-pp-row" prefetch={false}>
          <span className="af-pp-row-name">{m.finderLink}</span>
        </Link>
      ) : null}
    </div>
  )
}

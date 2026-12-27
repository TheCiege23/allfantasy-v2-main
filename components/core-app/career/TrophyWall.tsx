import Link from 'next/link'
import { tierLabel } from '@/lib/core-app/careerAwards'
import { careerSettingsText } from '@/lib/core-app/careerSettingsText'
import { careerPartMessages } from '@/lib/core-app/messages/careerParts'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { careerHref, type CareerFilter } from '@/lib/core-app/careerModel'
import type { HallLayout, Medal, Plaque, TrophyWallData } from '@/lib/core-app/trophyWall'

/**
 * The trophy wall — Hall of Fame as a gallery (see lib/core-app/trophyWall.ts).
 *
 * Shown on its own on a landscape touch tablet, where the list's single column wastes the width
 * and the person is most likely holding the screen up to look at it; everywhere else the list
 * stays the default and the wall is one tap away. The choice lives in the URL (`?layout=`), so a
 * wall is a link someone can send.
 */

function RingGlyph() {
  return (
    <svg className="af-tw-ring" viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">
      <circle cx="24" cy="28" r="14" fill="none" stroke="currentColor" strokeWidth="5" />
      <path d="M16 12 L24 4 L32 12 L24 20 Z" fill="currentColor" opacity="0.85" />
    </svg>
  )
}

function MedalGlyph({ tier }: { tier: Medal['tier'] }) {
  return (
    <svg className="af-tw-medal" data-tier={tier} viewBox="0 0 40 48" width="34" height="40" aria-hidden="true">
      <path d="M10 0 L20 16 L30 0" fill="none" stroke="currentColor" strokeWidth="4" opacity="0.6" />
      <circle cx="20" cy="30" r="14" fill="currentColor" />
      <circle cx="20" cy="30" r="9" fill="none" stroke="var(--bg)" strokeWidth="2" opacity="0.5" />
    </svg>
  )
}

function PlaqueCard({ p }: { p: Plaque }) {
  const m = useMessages(careerPartMessages)
  const { language } = useOptionalLanguage()
  return (
    <li className="af-tw-plaque" data-latest={p.latest ? '' : undefined}>
      <RingGlyph />
      <span className="af-tw-year">{p.season}</span>
      <span className="af-tw-league">{p.leagueName}</span>
      <span className="af-tw-meta">
        <span className="af-crl-plat">{p.platform}</span>
        {p.record ? <span>{m.regularSeason(p.record)}</span> : null}
      </span>
      {p.settingsLabel ? <span className="af-tw-settings">{careerSettingsText(p.settingsLabel, language)}</span> : null}
      {p.streak > 1 ? (
        <span className="af-tw-streak">{p.streak === 2 ? m.backToBack : m.straight(p.streak)}</span>
      ) : null}
    </li>
  )
}

export function HallLayoutToggle({ filter, layout }: { filter: CareerFilter; layout: HallLayout }) {
  const m = useMessages(careerPartMessages)
  return (
    <nav className="af-tw-toggle" aria-label={m.hallLayout}>
      <Link
        href={careerHref(filter, { view: 'hall', layout: 'wall' })}
        aria-current={layout === 'wall' ? 'page' : undefined}
        className="af-tw-toggle-opt"
      >
        {m.trophyWall}
      </Link>
      <Link
        href={careerHref(filter, { view: 'hall', layout: 'list' })}
        aria-current={layout === 'list' ? 'page' : undefined}
        className="af-tw-toggle-opt"
      >
        {m.list}
      </Link>
    </nav>
  )
}

export function TrophyWall({ wall }: { wall: TrophyWallData }) {
  const m = useMessages(careerPartMessages)
  const { language } = useOptionalLanguage()
  const { plaques, openSlot, medals, counts } = wall
  return (
    <div className="af-tw">
      <dl className="af-tw-counts">
        <div>
          <dt>{m.titles}</dt>
          <dd className="af-tw-gold">{counts.titles}</dd>
        </div>
        <div>
          <dt>{m.titleGames}</dt>
          <dd>{counts.finals ?? '—'}</dd>
        </div>
        <div>
          <dt>{m.playoffBerths}</dt>
          <dd>{counts.playoffs}</dd>
        </div>
        <div>
          <dt>{m.awards}</dt>
          <dd>{counts.awards}</dd>
        </div>
      </dl>

      <section aria-label={m.ringsLabel}>
        <p className="af-crl-head">{m.rings}</p>
        {plaques.length === 0 && !openSlot ? (
          <p className="af-crl-foot">
            {m.noRings}
          </p>
        ) : (
          <ul className="af-tw-plaques">
            {openSlot ? (
              <li className="af-tw-plaque af-tw-plaque--open">
                <span className="af-crl-tag">{m.ifYouWin}</span>
                <span className="af-tw-year">#{openSlot.ringNumber}</span>
                <span className="af-tw-league">{openSlot.title}</span>
                <span className="af-tw-meta">
                  <span className="af-crl-plat">{openSlot.platform}</span>
                  {openSlot.record ? <span>{m.soFar(openSlot.record)}</span> : null}
                </span>
              </li>
            ) : null}
            {plaques.map((p) => (
              <PlaqueCard key={p.key} p={p} />
            ))}
          </ul>
        )}
      </section>

      {medals.length > 0 ? (
        <section aria-label={m.cabinetLabel}>
          <p className="af-crl-head">{m.cabinet}</p>
          <ul className="af-tw-medals">
            {medals.map((x) => (
              <li key={x.key} className="af-tw-medalcard">
                <MedalGlyph tier={x.tier} />
                <span className="af-tw-medalname">{x.name}</span>
                <span className="af-tw-medaltier" data-tier={x.tier}>
                  {tierLabel(x.tier, language)} · {x.earnedSeason}
                </span>
                <span className="af-tw-medalev">{x.evidence}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className="af-crl-foot">
        {m.wallFoot}
      </p>
    </div>
  )
}

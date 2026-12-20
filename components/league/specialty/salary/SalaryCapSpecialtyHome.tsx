'use client'

import {
  SpecialtyCard,
  SpecialtyFeed,
  SpecialtyGrid,
  SpecialtyHero,
  SpecialtyRules,
  SpecialtyTag,
  spStyles,
  specialtyAsset,
} from '@/components/league/specialty/SpecialtyShell'
import type { SalaryCapSummary } from '@/components/salary-cap/types'
import { formatTagWindowEnd } from '@/lib/salary-cap/tagWindow'
import { OFFSEASON_STEPS, capBarSegments, contractTags } from '@/lib/salary-cap/capHomeView'
import { formatCapMoney, isOverCap } from '@/lib/salary-cap/capMoney'

import s from './salary-specialty.module.css'

/** Contract rows Cap home shows before "All N contracts" (the Contracts view has the full table). */
const HOME_CONTRACT_ROWS = 6

/*
 * Salary cap league home (handoff salary/SalaryCapHome): hero with cap space, the cap bar (active,
 * dead money, rollover credit), future years against the growing cap, the contracts table, and a rail
 * with the offseason calendar, the cap rules and the latest moves. Every figure is the summary route's.
 */

const money = formatCapMoney

const humanEvent = (t: string) => {
  if (t === 'contract_cut') return 'A contract was cut'
  if (t === 'snake_salary_scale_applied') return 'Rookie salary scale applied'
  const w = t.replace(/_/g, ' ')
  return w.charAt(0).toUpperCase() + w.slice(1)
}

export function SalaryCapSpecialtyHome({
  summary,
  onOpenContracts,
  onOpenBid,
  tradesHref,
}: {
  summary: SalaryCapSummary
  onOpenContracts: () => void
  onOpenBid: () => void
  tradesHref: string
}) {
  const cfg = summary.config
  const lg = summary.league ?? null
  const capYear = lg?.capYear ?? summary.ledger?.capYear ?? new Date().getFullYear()
  const projection = [...summary.futureProjection].sort((a, b) => a.capYear - b.capYear)
  const thisYear = projection.find((y) => y.capYear === capYear) ?? projection[0] ?? null
  const ceiling = thisYear?.capCeiling ?? cfg.startupCap
  const ledger = summary.ledger
  const reserve = summary.rookieReserve
  const bar = ledger ? capBarSegments(ledger, ceiling) : null
  const shownContracts = [...summary.contracts].sort((a, b) => b.salary - a.salary).slice(0, HOME_CONTRACT_ROWS)
  // A year's commitment is its contracts plus its dead money (FutureCapProjectionService keeps them apart).
  const committedIn = (y: { totalCapHit: number; deadMoney: number }) => y.totalCapHit + Math.max(0, y.deadMoney)
  const maxCol = Math.max(1, ...projection.map((y) => Math.max(y.capCeiling, committedIn(y))))
  // No phase stored means in season once the league has contracts; a league with none yet has not drafted, and calling
  // it 'in season' was wrong (2026-11-23).
  const phase = cfg.offseasonPhase ?? (summary.contracts.length ? 'in_season' : null)
  const dead = summary.deadContracts ?? []

  const rules = [
    'Every move is checked against this year’s cap and your future years.',
    cfg.deadMoneyEnabled
      ? `Cutting a player early costs ${cfg.deadMoneyPercentPerYear}% of the remaining salary per remaining year.`
      : 'Cutting a player early costs no dead money in this league.',
    cfg.rolloverEnabled ? `Up to ${money(cfg.rolloverMax)} of unused cap rolls over to next season.` : 'Unused cap does not roll over.',
    `Contracts run ${cfg.contractMinYears}–${cfg.contractMaxYears} years; the cap grows ${cfg.capGrowthPercent}% a year.`,
    'Trades move the contract and cap hit to the new team.',
  ]

  return (
    <>
      <SpecialtyHero
        format="salary"
        bannerSrc={specialtyAsset('salary', 'banner.svg')}
        emblemSrc={specialtyAsset('salary', 'emblem.svg')}
        emblemAlt="Salary cap league crest"
        chips={[
          lg?.sport ?? null,
          String(capYear),
          cfg.mode === 'bestball' ? 'Salary cap best ball' : 'Salary cap dynasty',
          lg?.teamCount ? `${lg.teamCount} teams` : null,
        ].filter((c): c is string => Boolean(c))}
        // The league name is already in the workspace header (and a long one ran to five lines here).
        title={<>Your <em>salary cap</em></>}
        headline={bar ? `${money(bar.committed)} of ${money(ceiling)} committed` : summary.contractsNote ? 'Waiting for contract data' : 'Join a team to see your cap.'}
        // No blurb (2026-11-24, the simplify pass): the headline, the cap bar and the contracts under it say
        // what a salary cap is with this team's own numbers. "Format rules FAQ" teaches the format.
        actions={[
          { label: 'Contracts', onClick: onOpenContracts, primary: true },
          ...(ledger ? [{ label: 'Free-agent bids', onClick: onOpenBid, testId: 'salary-open-bid' }] : []),
          { label: 'Trade with cap check', href: tradesHref },
        ]}
        clock={
          <div className={spStyles.clock} data-testid="salary-cap-space">
            <span className={spStyles.lbl}>Cap space</span>
            <span className={spStyles.clockValue}>{ledger ? money(ledger.capSpace) : '—'}</span>
            <span className={spStyles.clockCaption}>
              {ledger ? 'of ' + money(ceiling) : 'Unavailable'}
              {ledger && ledger.deadMoneyHit > 0 ? ` · after ${money(ledger.deadMoneyHit)} dead money` : ''}
            </span>
            {/* The Cap space screen warned; Cap home only showed a negative number (Salary Cap audit item 5). */}
            {ledger && isOverCap(ledger.capSpace) ? (
              <span className={s.overNote} role="status" data-testid="salary-over-cap">
                Over the cap by {money(-ledger.capSpace)}
              </span>
            ) : null}
          </div>
        }
      />
      {reserve && <section aria-label="Rookie budget" className="my-4 rounded-2xl border border-[var(--line)] bg-[var(--panel)] p-5">
        {reserve === 'unavailable' ? <p role="status">Rookie costs unavailable. Review pick ownership before trading.</p> : <>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div><p className={spStyles.lbl}>{reserve.year} · Estimated room after draft</p>
              <strong className="text-3xl tabular-nums">{money(reserve.available)}</strong></div>
            <a href={tradesHref} className="rounded-xl bg-[var(--accent)] px-4 py-3 font-semibold text-[var(--bg)]">Review both teams</a>
          </div>
          <p className="mt-3 text-sm text-[var(--text2)]"><strong>Chimmy</strong> · {money(reserve.amount)} reserved for {reserve.auction ? 'minimum auction bids. Winning bids may cost more.' : 'rookie picks at the highest price in each round.'}
            {reserve.available < 0 && ' Reduce commitments before drafting.'}</p>
        </>}
      </section>}
      <SpecialtyGrid
        main={
          <>
            <SpecialtyCard
              label={`${capYear} cap`}
              icon={specialtyAsset('salary', 'icon-cap.svg')}
              aside={
                <span className={spStyles.num} style={{ fontSize: 15 }}>
                  {bar ? `${money(bar.committed)} / ${money(ceiling)}` : '—'}
                </span>
              }
              testId="salary-cap-bar"
            >
              {bar ? (
                <>
                  <div className={s.capBar} role="img" aria-label={`Active ${money(bar.active)}, dead ${money(bar.dead)}, rollover ${money(bar.rollover)}`}>
                    <span className={s.segActive} style={{ width: `${bar.activePct}%` }} />
                    <span className={s.segDead} style={{ width: `${bar.deadPct}%` }} />
                    <span className={s.segRoll} style={{ width: `${bar.rolloverPct}%` }} />
                  </div>
                  <div className={s.legend}>
                    <span>
                      <i className={s.segActive} /> Active contracts {money(bar.active)}
                    </span>
                    <span>
                      <i className={s.segDead} /> Dead money {money(bar.dead)}
                    </span>
                    <span>
                      <i className={s.segRoll} /> Rollover credit +{money(bar.rollover)}
                    </span>
                  </div>
                </>
              ) : (
                <p className={spStyles.empty}>{summary.contractsNote ? 'Projections will appear after import.' : 'Join a team to see your projections.'}</p>
              )}
              {projection.length > 0 ? (
                <>
                  <h3 className={spStyles.lbl} style={{ margin: '10px 0 0' }}>
                    Five seasons · committed vs cap
                  </h3>
                  <div className={s.years}>
                    {projection.map((y) => {
                      // The engine's own verdict: projected space already nets dead money and rollover.
                      const over = y.projectedSpace < 0
                      const committed = committedIn(y)
                      return (
                        <div key={y.capYear} className={s.year} data-cap-year={y.capYear}>
                          <div className={s.col}>
                            <span
                              className={`${s.fill} ${over ? s.fillOver : ''}`}
                              style={{ height: `${Math.min(100, (committed / maxCol) * 100)}%` }}
                            />
                            <span className={s.capLine} style={{ bottom: `${Math.min(100, (y.capCeiling / maxCol) * 100)}%` }} />
                          </div>
                          <b>{y.capYear}</b>
                          <span>
                            {money(committed)} / {money(y.capCeiling)}
                          </span>
                          {over ? <SpecialtyTag tone="zone">Over the cap</SpecialtyTag> : null}
                        </div>
                      )
                    })}
                  </div>
                </>
              ) : null}
            </SpecialtyCard>

            {/*
              The biggest contracts, not all of them: the full list (20+ tall rows on a phone) pushed the offseason
              calendar and the cap rules out of reach (2026-11-07, Salary Cap audit item 4). The Contracts view has the
              full table; cut players' dead money always shows here because it is this year's cap charge.
            */}
            <SpecialtyCard label="Contracts" icon={specialtyAsset('salary', 'icon-contract.svg')} testId="salary-contracts">
              {summary.contracts.length === 0 && dead.length === 0 ? (
                <p className={spStyles.empty}>No contracts on your roster yet.</p>
              ) : (
                <div className={s.tblWrap}>
                  <table className={s.tbl}>
                    <thead>
                      <tr>
                        <th scope="col">Player</th>
                        <th scope="col" className={s.posCol}>Pos</th>
                        <th scope="col" className={s.n}>
                          Salary
                        </th>
                        <th scope="col" className={s.n} aria-label="Years left">
                          <span className={s.thLong}>Years left</span>
                          <span className={s.thShort} aria-hidden="true">Yrs</span>
                        </th>
                        <th scope="col" className={s.statusCol}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shownContracts.map((c) => (
                        <tr key={c.id}>
                          <td>
                            <strong>{c.playerName ?? 'Unknown player'}</strong>
                            <span className={s.tagsUnder}>
                              <span className={s.pos}>{c.position ?? '—'}</span>
                              {contractTags(c, cfg, capYear + 1).map((t) => (
                                <SpecialtyTag key={t.label} tone={t.tone}>
                                  {t.label}
                                </SpecialtyTag>
                              ))}
                            </span>
                          </td>
                          <td className={s.posCol}>
                            <span className={s.pos}>{c.position ?? '—'}</span>
                          </td>
                          <td className={s.n}>{money(c.salary)}</td>
                          <td className={s.n}>{Math.max(0, c.yearsRemaining) + 1}</td>
                          <td className={s.statusCol}>
                            <div className={s.tags}>
                              {contractTags(c, cfg, capYear + 1).map((t) => (
                                <SpecialtyTag key={t.label} tone={t.tone}>
                                  {t.label}
                                </SpecialtyTag>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                      {dead.map((d) => (
                        <tr key={d.id}>
                          <td>
                            <strong>{d.playerName ?? 'Unknown player'}</strong>
                            <span className={s.tagsUnder}>
                              <span className={s.pos}>{d.position ?? '—'}</span>
                              <SpecialtyTag tone="zone">Cut · dead money</SpecialtyTag>
                            </span>
                          </td>
                          <td className={s.posCol}>
                            <span className={s.pos}>{d.position ?? '—'}</span>
                          </td>
                          <td className={s.n}>{money(d.deadThisYear)}</td>
                          <td className={s.n}>—</td>
                          <td className={s.statusCol}>
                            <SpecialtyTag tone="zone">Cut · dead money</SpecialtyTag>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {summary.contracts.length > shownContracts.length ? (
                    <button type="button" className={`${spStyles.btn} ${s.allContracts}`} onClick={onOpenContracts}>
                      All {summary.contracts.length} contracts
                    </button>
                  ) : null}
                </div>
              )}
            </SpecialtyCard>
          </>
        }
        rail={
          <>
            {summary.expiringCount > 0 && (
              <SpecialtyCard label="Contract decisions">
                <strong className={s.expiring}>{summary.expiringCount} expiring</strong>
                <p className={spStyles.t2}>
                  {cfg.extensionsEnabled ? 'Review final-year extensions before renewal. ' : 'These contracts end at renewal. '}
                  {cfg.franchiseTagEnabled && (cfg.tagWindowOpen
                    ? cfg.offseasonPhaseEndsAt ? 'Tags close ' + formatTagWindowEnd(cfg.offseasonPhaseEndsAt) + '.' : 'The tag window is open.'
                    : 'The tag window is closed.')}
                </p>
                <button type="button" className={spStyles.btn} onClick={onOpenContracts}>Review contracts</button>
              </SpecialtyCard>
            )}
            {/* In season the calendar is reference, so it folds (2026-11-24); in the offseason it is the live schedule and stays open. */}
            <SpecialtyCard label="Offseason calendar" testId="salary-offseason" fold={phase === 'in_season'}>
              <ul className={spStyles.feed}>
                {OFFSEASON_STEPS.filter(
                  (step) => (step.phase !== 'extension' || cfg.extensionsEnabled) && (step.phase !== 'tag' || cfg.franchiseTagEnabled) && (step.phase !== 'rollover' || cfg.rolloverEnabled),
                ).map((step) => (
                  <li key={step.phase} className={spStyles.feedItem}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={specialtyAsset('salary', step.phase === 'tag' ? 'icon-tag.svg' : step.phase === 'fa_open' ? 'icon-cap.svg' : 'icon-contract.svg')}
                      alt=""
                      aria-hidden
                    />
                    <div className={spStyles.feedText}>
                      <strong>
                        {step.title}
                        {phase === step.phase ? ' · now' : ''}
                      </strong>
                      <span>{step.sub}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </SpecialtyCard>
            <SpecialtyCard label="Cap rules" testId="salary-cap-rules" fold>
              <SpecialtyRules rules={rules} />
            </SpecialtyCard>
            <SpecialtyCard label="Latest">
              <SpecialtyFeed
                empty="No cap moves yet."
                items={summary.events.slice(0, 6).map((e, i) => ({
                  id: `${e.createdAt}-${i}`,
                  icon: specialtyAsset('salary', e.eventType === 'contract_cut' ? 'icon-dead.svg' : 'icon-contract.svg'),
                  title: humanEvent(e.eventType),
                  sub: new Date(e.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
                }))}
              />
            </SpecialtyCard>
          </>
        }
      />
    </>
  )
}

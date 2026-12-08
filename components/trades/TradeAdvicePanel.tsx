import { TradeOptionsPanel, type TradeOption } from './TradeOptionsPanel'
import type { TradeAdvice, TradeAdviceTeam } from '@/lib/decision-os/trade/tradeAdvice'

function TeamRead({ team, side }: { team: TradeAdviceTeam; side: string }) {
  const lineup = team.lineup
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3">
      <h3 className="font-semibold">{side} · {team.name}</h3>
      {team.season ? <div className="mt-2 text-sm text-white/80">
        <div className="font-medium">{team.season.label}</div>
        <div>{team.season.detail}</div>
        {team.season.chopMargin && <div>
          {team.season.chopMargin.protected && <div>Week {team.season.chopMargin.week} · Protected by immunity</div>}
          {team.season.chopMargin.before != null && team.season.chopMargin.after != null &&
            <div>Projected points above the Week {team.season.chopMargin.week} cut · {team.season.chopMargin.before} → {team.season.chopMargin.after}</div>}
          {!team.season.chopMargin.protected && team.season.chopMargin.beforeChopPct != null && team.season.chopMargin.afterChopPct != null &&
            <div>Modeled elimination risk · {team.season.chopMargin.beforeChopPct}% → {team.season.chopMargin.afterChopPct}%</div>}
        </div>}
        {team.season.currentPlayoffPct != null && <>
          <div>Modeled playoff chance · {team.season.currentPlayoffPct}%{team.season.offerPlayoffPct != null ? ` → ${team.season.offerPlayoffPct}%` : ' before the trade'}</div>
          {team.season.currentTitlePct != null && <div>
            Modeled title chance · {team.season.currentTitlePct}%{team.season.offerTitlePct != null ? ` → ${team.season.offerTitlePct}%` : ' before the trade'}
          </div>}
          <div className="text-xs text-white/65">{team.season.forecastBasis}</div>
        </>}
      </div> : null}
      {team.roto && <div className="mt-2 space-y-1 text-sm text-white/80">
        <h4 className="font-medium">{team.roto.basis ? 'Rotisserie outlook' : `Rotisserie outlook through Week ${team.roto.throughWeek}`}</h4>
        <p>Projected standings points · {team.roto.beforePoints} → {team.roto.afterPoints}</p>
        <p>Projected league rank · {team.roto.beforeRank} → {team.roto.afterRank}</p>
        <p className="text-xs text-white/65">{team.roto.basis ?? `The offer changes lineups starting Week ${team.roto.tradeWeek}. Both scenarios use the same estimate for any scoring period already underway.`}</p>
        {!!team.roto.categories.length && <ul aria-label="Rotisserie points by category" className="flex flex-wrap gap-x-3 gap-y-1">
          {team.roto.categories.map((category) => <li key={category.label}>{category.label} · {category.before} → {category.after}</li>)}
        </ul>}
      </div>}
      {!!team.divisionForecasts?.length && <div className="mt-3 space-y-2 text-sm text-white/80">
        {team.divisionForecasts.map((forecast) => <div key={forecast.division} className="rounded-lg bg-black/20 p-2">
          <h4 className="font-medium">{forecast.division} season projection</h4>
          <p>{forecast.pointsSoFar} points scored · Through Week {forecast.throughWeek}</p>
          <p>Projected points · {forecast.beforePoints}{forecast.afterPoints == null ? '' : ` → ${forecast.afterPoints}`}</p>
          <p>Average projected rank · {forecast.beforeRank}{forecast.afterRank == null ? '' : ` → ${forecast.afterRank}`}</p>
          {forecast.currentPlayoffPct != null && <p>Playoff qualification · {forecast.currentPlayoffPct}%{forecast.offerPlayoffPct == null ? ' before the trade' : ` → ${forecast.offerPlayoffPct}%`}</p>}
          <p className="text-xs text-white/65">
            {forecast.standingsModel === 'separate' ? 'Separate division standings.' : `Division points in the league’s ${forecast.standingsModel} standings model.`}
            {' '}{forecast.tradeWeek == null ? 'A complete period could not be projected for the offer.' : `The offer changes Week ${forecast.tradeWeek} only.`}
          </p>
        </div>)}
      </div>}
      {lineup ? <div className="mt-3 space-y-1 text-sm text-white/80">
        <p><strong>{lineup.before} → {lineup.after}</strong> {lineup.unit}</p>
        <p className="text-xs text-white/65">{lineup.period}</p>
        {lineup.schedule && <details className="mt-2 rounded-lg bg-black/20 p-2">
          <summary className="cursor-pointer font-medium">Scheduled games · {lineup.schedule.start} through {lineup.schedule.end}</summary>
          <p className="my-2 text-xs">{lineup.schedule.basis}</p>
          {lineup.schedule.threshold && <p className="text-xs">{lineup.schedule.threshold}</p>}
          <ul className="mt-2 space-y-1">{lineup.schedule.metrics.map((metric) => <li key={metric.label}>
            {metric.label} · {metric.before} → {metric.after}
          </li>)}</ul>
          {!!lineup.schedule.reportedStarts?.length && <ul className="mt-2 space-y-1" aria-label="Reported starts">
            {lineup.schedule.reportedStarts.map((row, index) => <li key={index}>
              {row.day} · {row.name} ({row.team}) · {row.status} · {row.source}
            </li>)}
          </ul>}
        </details>}
        {!!lineup.missingProjectionCount && <p>{lineup.missingProjectionCount} rostered {lineup.missingProjectionCount === 1 ? 'player has' : 'players have'} no comparable projection.</p>}
        {lineup.slotChanges?.length ? <details className="mt-2 rounded-lg bg-black/20 p-2" open>
          <summary className="cursor-pointer font-medium">Starting slot changes</summary>
          <dl className="mt-2 space-y-1">
            {lineup.slotChanges.map(({ slot, before, after, vacanciesBefore, vacanciesAfter }) => <div key={slot} className="grid grid-cols-[3.5rem_1fr] gap-x-2">
              <dt className="font-medium">{slot}</dt>
              <dd>{[...before, ...(vacanciesBefore ? [`${vacanciesBefore} open`] : [])].join(', ')} → {[...after, ...(vacanciesAfter ? [`${vacanciesAfter} open`] : [])].join(', ')}</dd>
            </div>)}
          </dl>
        </details> : <>
          {lineup.starts.length > 0 && <p>Enter best lineup · {lineup.starts.join(', ')}</p>}
          {lineup.leaves.length > 0 && <p>Leave best lineup · {lineup.leaves.join(', ')}</p>}
        </>}
        {!!lineup.categories?.length && (
          <ul className="flex flex-wrap gap-2" aria-label="Projected category changes">
            {lineup.categories.map((category) => <li key={category.label} className="rounded bg-black/30 px-2 py-1">
              {category.label} {category.delta > 0 ? '+' : ''}{category.delta}
            </li>)}
          </ul>
        )}
      </div> : team.rosterGap && <p className="mt-2 text-sm text-white/70">{team.rosterGap}</p>}
    </div>
  )
}

export function TradeAdvicePanel({ advice, onDraft }: { advice: TradeAdvice; onDraft?: (option: TradeOption) => void }) {
  return (
    <section className="mt-4 rounded-2xl border border-white/15 p-4 text-white" aria-live="polite" data-testid="trade-decision-advice">
      <h2 className="text-lg font-bold">{advice.headline}</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-white/85">
        {advice.reasons.map((reason) => <li key={reason}>{reason}</li>)}
      </ul>
      {!!advice.decisionChanges?.length && <details className="mt-3 rounded-lg bg-white/5 p-3 text-sm" open>
        <summary className="font-semibold">What could change the decision?</summary>
        <ul className="mt-1 list-disc space-y-1 pl-5">{advice.decisionChanges.map((reason) => <li key={reason}>{reason}</li>)}</ul>
      </details>}
      {advice.pickScenarios && <details className="mt-3 rounded-lg bg-white/5 p-3 text-sm" open>
        <summary className="font-semibold">Where {advice.pickScenarios.name} lands</summary>
        <ul className="mt-1 grid gap-2 sm:grid-cols-3">{advice.pickScenarios.scenarios.map((scenario) => <li key={scenario.tier}>
          <span className="capitalize">{scenario.tier === 'mid' ? 'middle' : scenario.tier}</span> · {scenario.letter} · {scenario.leagueValuePct > 0 ? '+' : ''}{scenario.leagueValuePct}%
        </li>)}</ul>
        <p>Each scenario grades the same offer with this pick in a different part of its round.</p>
      </details>}
      {advice.eligibility && <details className="mt-3 rounded-lg bg-white/5 p-3 text-sm" open={advice.eligibility.status !== 'checked'}>
        <summary className="font-semibold">{advice.eligibility.status === 'blocked' ? 'This offer needs a change' :
          advice.eligibility.status === 'partial' ? 'Some trade rules still need verification' : 'Saved trade rules checked'}</summary>
        <ul className="mt-1 list-disc space-y-1 pl-5">{advice.eligibility.notes.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        {advice.collegeHoldings?.map((team) => <p key={team.team}>{team.team} · College slots {team.before} → {team.after} of {team.limit}</p>)}
      </details>}
      {advice.you && <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <TeamRead team={advice.you} side="Your team" />
        {advice.partner ? <TeamRead team={advice.partner} side="Other team" /> :
          <p className="self-center text-sm text-white/70">The other roster could not be verified from the offer.</p>}
      </div>}
      {!!advice.forecastGaps?.length && <div className="mt-3 rounded-lg bg-white/5 p-3 text-sm">
        <h3 className="font-semibold">Playoff forecast data</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5">{advice.forecastGaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
      </div>}
      {advice.rotoGap && <p className="mt-3 rounded-lg bg-white/5 p-3 text-sm">{advice.rotoGap}</p>}
      {advice.horizon && <div className="mt-3 rounded-lg bg-white/5 p-3 text-sm">
        <h3 className="font-semibold">Player value across seasons</h3>
        <p>{advice.horizon.unit}. Future production is discounted. Picks and FAAB are valued separately.</p>
        <p>This season · Send {advice.horizon.giveNow} · Receive {advice.horizon.getNow}</p>
        <p>Future seasons · Send {advice.horizon.giveFuture} · Receive {advice.horizon.getFuture}</p>
      </div>}
      {!!advice.divisionImpacts?.length && <div className="mt-3 text-sm">
        {advice.divisionImpacts.map((division) => <p key={division.division}>{division.division} · Send {division.giveValue} · Receive {division.getValue}</p>)}
      </div>}
      {(advice.valuationBasis || !!advice.evidence?.length) && <details className="mt-3 text-sm">
        <summary className="cursor-pointer">How the offer was valued</summary>
        {advice.valuationBasis && <p className="mt-1 text-white/80">{advice.valuationBasis}</p>}
        {!!advice.evidence?.length && <ul>{advice.evidence.map((line, index) => <li key={index}>{line.name} · {line.source.replaceAll('_', ' ')}
          {line.asOf ? ` · ${line.asOf.slice(0, 10)}` : ''}</li>)}</ul>}
      </details>}
      {advice.zombieOutcome && <div className="mt-3 rounded-lg bg-white/5 p-3 text-sm">
        <h3 className="font-semibold">Modeled Zombie outcome · Week {advice.zombieOutcome.week}</h3>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {([['Your team', advice.zombieOutcome.you], ['Other team', advice.zombieOutcome.other]] as const).map(([label, result]) => (
            <div key={label}>
              <h4 className="font-medium">{label}</h4>
              <p>Fantasy points · {result.before.points} → {result.after.points}</p>
              <p>Infection · {result.before.infected ? 'Yes' : 'No'} → {result.after.infected ? 'Yes' : 'No'}</p>
              {(result.before.revived || result.after.revived) && <p>Revival · {result.before.revived ? 'Yes' : 'No'} → {result.after.revived ? 'Yes' : 'No'}</p>}
              <p>Usable inventory after the week · {result.before.inventoryAfter} → {result.after.inventoryAfter}</p>
              <p>Eligible trade partners after the week · {result.before.eligiblePartners} → {result.after.eligiblePartners}</p>
              {(result.before.weeklyWinnings !== 0 || result.after.weeklyWinnings !== 0) && <p>Weekly winnings · {result.before.weeklyWinnings} → {result.after.weeklyWinnings}</p>}
              {result.season.before.cashPayoutCents != null && result.season.after.cashPayoutCents != null &&
                <p>Modeled cash payout · ${(result.season.before.cashPayoutCents / 100).toFixed(2)} → ${(result.season.after.cashPayoutCents / 100).toFixed(2)}</p>}
              {result.throughWeek > advice.zombieOutcome!.week && <p>Trade-eligible weeks through Week {result.throughWeek} · {result.season.before.eligibleWeeks} → {result.season.after.eligibleWeeks}</p>}
            </div>
          ))}
        </div>
      </div>}
      {advice.contracts && <details className="mt-3 text-sm" open={!advice.contracts.legal}><summary className="cursor-pointer">Contract value and cap commitments</summary>
        <p>Contract terms and any recent winning bids in this league. Cap space reflects commitments already on file.</p>
        <ul>{advice.contracts.players.map((player, index) => <li key={index}>{player.side === 'give' ? 'Send' : 'Receive'} {player.name}
          {' · $'}{player.salary}/year through {player.expires}
          {player.marketSalary != null ? ` · Prior winning bid $${player.marketSalary} in ${player.marketYear}` : ''}
          {player.annualBidGap != null ? ` · Annual surplus vs. bid ${player.annualBidGap >= 0 ? '+' : '−'}$${Math.abs(player.annualBidGap)}` : ''}</li>)}</ul>
        <ul>{advice.contracts.years.map((year) => <li key={year.year}>
          {year.year} · Your cap hit {year.yourBefore} → {year.yourAfter} of {year.yourLimit}{year.yourLegal ? '' : ' · Fails league rules'}
          {' · Their cap hit '}{year.theirBefore} → {year.theirAfter} of {year.theirLimit}{year.theirLegal ? '' : ' · Fails league rules'}
        </li>)}</ul>
      </details>}
      {!!advice.rankEvidence?.length && <details className="mt-3 text-sm"><summary className="cursor-pointer">Market rankings</summary>
        <ul>{advice.rankEvidence.map((line, index) => <li key={index}>{line.name} · {line.source} {line.rank}
          {line.asOf ? ` · ${line.asOf.slice(0, 10)}` : ''}</li>)}</ul>
      </details>}
      {advice.fantasyProsStatus === 'unsupported' && <p className="mt-2 text-sm">FantasyPros rankings are unavailable for this sport.</p>}
      {advice.fantasyProsStatus === 'unavailable' && <p className="mt-2 text-sm">FantasyPros rankings could not be verified for this season.</p>}
      {!!advice.packageCounters?.length && <section className="mt-3 rounded-lg bg-white/5 p-3 text-sm">
        <h3 className="font-semibold">Counters to this offer</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5">{advice.packageCounters.map((counter) => <li key={counter.add}>
          Ask {counter.partner} to add {counter.add} · Grade {counter.letter} · League-value gap {counter.leagueValuePct}%
          {counter.lineup && <> · Your lineup {counter.lineup.delta > 0 ? '+' : ''}{counter.lineup.delta} {counter.lineup.unit}</>}
        </li>)}</ul>
      </section>}
      {advice.options && <TradeOptionsPanel options={advice.options} baseline={{ lineup: advice.you?.lineup ?? null, partner: advice.partner?.lineup ?? null,
        value: advice.leagueValuePct, roto: advice.you?.roto?.delta }} offer onDraft={onDraft} />}
    </section>
  )
}

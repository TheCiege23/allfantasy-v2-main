import type { TradeGoal, TradeOptions } from '@/lib/decision-os/trade/tradeAlternatives'
import type { TradeAdviceLineup } from '@/lib/decision-os/trade/tradeAdvice'

const goalLabels: Record<TradeGoal, string> = { 'win-now': 'Make the playoffs', balanced: 'Balance now and later', rebuild: 'Build for future seasons' }
const delta = (points: number) => points > 0 ? `+${points}` : String(points)

export type TradeOption = TradeOptions['alternatives'][number]

export function TradeGoalPicker({ goal, onChange, allowSaved = false }: {
  goal: TradeGoal | ''; onChange: (value: TradeGoal | '') => void; allowSaved?: boolean
}) {
  return <label className="flex min-w-0 flex-wrap items-center gap-2">
    <span className="text-sm">Trade goal</span>
    <select className="rounded-md border border-current bg-slate-950 px-2 py-1.5 text-sm text-white" value={goal}
      onChange={(event) => onChange(event.target.value as TradeGoal | '')}>
      {allowSaved && <option value="">Use my league strategy</option>}
      {Object.entries(goalLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  </label>
}

export function TradeOptionsPanel({ options, offer = false, baseline, onDraft }: {
  options: TradeOptions; offer?: boolean
  baseline?: { lineup: TradeAdviceLineup | null; partner: TradeAdviceLineup | null; value: number | null; roto?: number }
  onDraft?: (option: TradeOption) => void
}) {
  return <section className="mt-4 space-y-3 rounded-xl border border-white/10 p-3" aria-label="Trade and waiver alternatives">
    <h3 className="font-semibold">{offer ? 'What else can I do?' : 'Injury replacement options'}</h3>
    <p className="text-sm text-white/75">{goalLabels[options.goal]}{options.alternatives.length || options.waiver ? ` · ${options.period}` : ''}</p>
    {options.injuries.length > 0 && <p className="text-sm">
      Unavailable · {options.injuries.map((player) => `${player.name} (${player.status})`).join(', ')}
    </p>}
    {offer && <p className="text-sm text-white/75">Keep your current roster · 0 change</p>}
    {options.waiver && <div className="rounded-lg bg-white/5 p-2 text-sm">
      <strong>Keep your trade assets and claim {options.waiver.player.name}</strong>
      <p>{options.waiver.drop ? `Drop ${options.waiver.drop.name} · ` : ''}{delta(options.waiver.lineupGain)} {options.unit}</p>
      {options.waiver.openingFilled && <p>Fills an open starting position.</p>}
    </div>}
    {(options.alternatives.length > 0 || baseline) &&
      /* Columns by the width this list is given, not the window: the offer popup is narrow on a wide screen. */
      <ul className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 15rem), 1fr))', overflowWrap: 'anywhere' }}>
        {baseline && <li className="min-w-0 rounded-lg border border-white/15 p-2 text-sm">
          <strong>Received offer</strong>
          <p>{baseline.value == null ? 'League value unavailable' : `Your league-value gap ${delta(baseline.value)}%`}</p>
          {baseline.lineup ? <p>Your lineup {delta(baseline.lineup.delta)} {baseline.lineup.unit}</p> : <p>Your lineup impact unavailable</p>}
          {baseline.roto != null && <p>Roto standing points {delta(baseline.roto)}</p>}
          {baseline.partner && <p>Other lineup {delta(baseline.partner.delta)} {baseline.partner.unit}</p>}
          {!!baseline.lineup?.starts.length && <p>Enters: {baseline.lineup.starts.join(', ')}</p>}
          {!!baseline.lineup?.leaves.length && <p>Leaves: {baseline.lineup.leaves.join(', ')}</p>}
        </li>}
        {options.alternatives.slice(0, offer ? 3 : 4).map((pick) => <li className="min-w-0 rounded-lg bg-white/5 p-2 text-sm" key={pick.teamId}>
        <strong>{pick.team}</strong>
        {pick.betterThanOffer && <span className="ml-2 text-emerald-300">Better projected fit and at least as much league value</span>}
        <p>Offer {pick.give.name} for {pick.get.name} ({pick.get.position})</p>
        <p>Your lineup {delta(pick.lineupGain)} · Their lineup {delta(pick.partnerGain)} {options.unit}</p>
        <p>Your league-value gap {delta(pick.leagueValuePct)}%</p>
        {pick.roto && <p>Roto standings points · You {delta(pick.roto.yours)} · Other team {delta(pick.roto.theirs)}</p>}
        {!!pick.starters?.enter.length && <p>Enters: {pick.starters.enter.join(', ')}</p>}
        {!!pick.starters?.leave.length && <p>Leaves: {pick.starters.leave.join(', ')}</p>}
        <p className="text-white/75">{pick.reasons.join(' ')}</p>
        {onDraft && <button type="button" className="af-btn af-btn--ghost mt-2 max-w-full" style={{ whiteSpace: 'normal' }} onClick={() => onDraft(pick)}>Review this trade in the builder</button>}
      </li>)}</ul>}
    {options.note && <p className="text-sm text-white/75">{options.note}</p>}
  </section>
}

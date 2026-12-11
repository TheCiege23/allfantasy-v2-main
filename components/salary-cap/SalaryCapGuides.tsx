import { overCapPolicy } from '@/lib/salary-cap/overCapPolicy'

const guides = [
  ['Building a contract dynasty', 'You keep the player for the term of the deal. Before committing, compare the final season with the years when your other starters expire.', 'A three-year deal signed in 2026 runs through 2028. Budget for the next negotiation in 2028.'],
  ['Reading your cap', 'Subtract active salaries and dead money from the season ceiling, including any rollover. During a startup auction, leave the reserve shown in Rules.', 'With a $250 ceiling, $190 in salaries and $12 in dead money, you have $48 left before any auction reserve.'],
  ['Going over the cap', overCapPolicy, 'If a trade works today, check next year too. A future commitment can block the swap.'],
  ['Cutting a player', 'Check the cut charge before releasing a player. Under standard rules the current salary stays on the books. Remaining years create one charge next season, rounded up.', 'Cutting a $15 player with three seasons left costs $15 now and $8 next year at the default 25% rate.'],
  ['Using your extension', 'When enabled, one final-year player per team can get up to three additional seasons. The current year counts toward the maximum contract length.', 'A team with a three-year maximum can add two seasons. The new salary has to fit in all three years.'],
  ['Pricing a franchise tag', 'When tags are enabled, open Contracts during the offseason tag window. Compare the top eight salaries at the position with the current salary plus growth. The higher price wins.', 'A $20 salary with 5% growth becomes $21. A $24 positional average raises the tag to $24. A trade carries the tag with the player.'],
  ['Rookies and the practice squad', 'Check rookie years and draft-slot salaries before trading a pick. A practice squad cut uses a separate rate and has no next-year charge.', 'At the standard 25% rate, cutting a practice squad player with an $11 salary costs $3 this year.'],
  ['Restricted free agency', 'Restricted free agent tenders and matching rights are unavailable. An expiring contract does not give the former team a matching window.', 'Check extension and tag eligibility before the contract expires.'],
  ['College leagues, Devy and C2C', 'College football and basketball have their own salary cap leagues. Combined Devy and Campus to Canton contracts are unavailable.', 'College defaults use a $200 cap, zero annual growth and two-year rookie deals. Confirm your league’s actual settings before bidding.'],
]

export function SalaryCapGuides() {
  return <section className="my-6 rounded-2xl border border-[var(--line)] p-4 sm:p-6">
    <h2 className="mb-3 text-lg font-semibold">Learn Salary Cap</h2>
    <div className="divide-y divide-[var(--line)]">
      {guides.map(([title, description, example]) => <details key={title}>
        <summary className="min-h-11 cursor-pointer py-3 font-medium">{title}</summary>
        <p className="text-sm leading-6">{description}</p><p className="my-3 text-sm leading-6">{example}</p>
      </details>)}
    </div>
  </section>
}

import Image from 'next/image'
import type { OutbreakReport } from '@/lib/zombie/outbreakReport'

function ReportSection({ title, lines, art }: { title: string; lines: string[]; art?: string }) {
  if (!lines.length) return null
  return <section className="rounded-xl border border-white/15 p-3">
    <h4 className="mb-2 text-sm font-bold text-white">{title}</h4>
    <div className="flex items-start gap-2">
      {art && <Image width={36} height={36} src={'/zombie/art/' + art + '.svg'} alt="" />}
      <ul className="min-w-0 space-y-1 text-sm text-slate-200">
        {lines.map((line, i) => <li key={i} className="whitespace-pre-line break-words">{line}</li>)}
      </ul>
    </div>
  </section>
}

export function ZombieOutbreakReportCard({ report }: { report: OutbreakReport }) {
  const { week, survivors, zombies, whisperers, infections, revivals, items, combat, danger, roster, extras, prize, corrected } = report
  return <section aria-label={'Week ' + week + ' Outbreak Report'} className="w-full max-w-2xl min-w-0 space-y-3 rounded-2xl border border-lime-300/30 bg-[#11171e] p-3 text-white sm:p-4" data-testid="zombie-outbreak-report">
    <div className="flex items-center gap-2"><Image width={34} height={34} src="/zombie/art/status-whisperer.svg" alt="" /><p className="text-sm font-bold text-lime-200">AllFantasy</p></div>
    <h3 className="text-xl font-extrabold tracking-tight sm:text-2xl">Week {week} Outbreak Report{corrected ? ' · Corrected' : ''}</h3>
    <dl className="grid grid-cols-3 gap-1.5">
      {[['Survivors', survivors], ['Zombies', zombies], ['Whisperers', whisperers]].map(([label, count]) => <div key={label} className="flex min-w-0 flex-col-reverse rounded-lg border border-white/15 bg-[#1b2524] px-1.5 py-2 sm:px-3"><dt className="text-[11px] text-slate-200">{label}</dt><dd className="text-xl font-black text-lime-200">{count}</dd></div>)}
    </dl>
    <div className="grid gap-2 sm:grid-cols-2">
      <ReportSection title="New infections" lines={infections.length ? infections : ['None this week.']} art="status-zombie" />
      <ReportSection title="Items and combat" lines={[...items, ...combat, ...revivals.map(name => name + ' · Revived Survivor')]} art="serum" />
    </div>
    <ReportSection title={'On the Chompin’ Block · Week ' + (week + 1)} lines={danger} art="ambush" />
    {prize && <p className="whitespace-pre-line text-sm text-amber-100">{prize}</p>}
    {extras.length > 0 && <ul className="space-y-1 text-sm text-slate-200">{extras.map((line, index) => <li key={index} className="whitespace-pre-line break-words">{line}</li>)}</ul>}
    {!!roster.length && <details className="border-t border-white/10 pt-2"><summary className="min-h-9 cursor-pointer text-sm font-semibold text-sky-200">See all teams</summary><ul className="space-y-1 text-sm text-slate-200">{roster.map((line, index) => <li key={index} className="break-words">{line}</li>)}</ul></details>}
  </section>
}

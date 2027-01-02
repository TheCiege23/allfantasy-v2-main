import { redirect } from 'next/navigation'
import { getAdminAccessState } from '@/lib/adminAuth'
import { prisma } from '@/lib/prisma'
import { aggregateCosts } from '@/lib/telemetry/chimmyCosts'

export const dynamic = 'force-dynamic'
const money = (amount: number) => '$' + amount.toFixed(4)
const format = (n: number) => n.toLocaleString('en-US')
const limit = 5000

export default async function ChimmyCostsPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const access = await getAdminAccessState()
  if (access.status !== 'admin') redirect('/admin')
  const today = new Date().toISOString().slice(0, 10)
  const date = (await searchParams).day
  const day = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date && Date.parse(date) >= Date.now() - 32 * 86400000 ? date : today
  const start = new Date(day + 'T00:00:00Z')
  const events = await prisma.apiUsageEvent.findMany({
    where: { ts: { gte: start, lt: new Date(start.getTime() + 86400000) }, scope: 'api', endpoint: { startsWith: 'llm/' } },
    orderBy: { ts: 'desc' }, take: limit + 1, select: { tool: true, meta: true, ok: true },
  }).catch(() => null)
  const rows = aggregateCosts(events?.slice(0, limit) ?? [])
  const sum = (key: 'calls' | 'cost' | 'priced' | 'failed') => rows.reduce((n, row) => n + row[key], 0)
  return <main className="min-h-screen bg-slate-950 px-4 py-10 text-slate-100">
    <div className="mx-auto max-w-6xl space-y-6">
      <a href="/admin" className="text-teal-300">← Admin</a>
      <h1 className="text-3xl font-bold">Chimmy and model costs</h1>
      <p className="text-sm text-slate-300">Hugging Face credential {process.env.HF_TOKEN?.trim() ? 'configured' : 'absent'}. A configured credential still requires provider access and credits.</p>
      <form className="flex flex-wrap items-center gap-3">
        <label>Day in UTC <input className="rounded-lg bg-slate-800 p-2" name="day" type="date" max={today}
          min={new Date(Date.now() - 31 * 86400000).toISOString().slice(0, 10)} defaultValue={day} /></label>
        <button className="rounded-lg bg-teal-300 px-4 py-2 text-slate-950">Show usage</button>
      </form>
      {!events ? <p role="alert">Usage is unavailable. Try again later.</p> : !rows.length ? <p>No metered calls on this day.</p> : <>
        {events.length > limit && <p role="status" className="text-amber-300">Showing the latest {format(limit)} events only. Totals cover that sample.</p>}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ['Recorded calls', format(sum('calls'))], ['Failed attempts', format(sum('failed'))],
            ['Calls without pricing', format(sum('calls') - sum('priced'))],
            ['Estimated token cost', sum('priced') ? money(sum('cost')) : 'Unavailable'],
          ].map(([title, value]) => <section key={title} className="rounded-xl border border-slate-700 bg-slate-900 p-4">
            <p className="text-xs text-slate-300">{title}</p><p className="mt-1 text-xl font-semibold">{value}</p>
          </section>)}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm tabular-nums">
            <caption className="pb-3 text-left text-base font-semibold">Usage by feature and model · {day}</caption>
            <thead><tr>{['Feature and model', 'Calls', 'Failed', 'Input', 'Cached reads', 'Output', 'Priced', 'Est. USD'].map(t =>
              <th key={t} className="whitespace-nowrap p-3">{t}</th>)}</tr></thead>
            <tbody>{rows.map(row => <tr key={row.feature + '/' + row.model} className="border-t border-slate-700">
              <th className="p-3 font-medium">{row.feature}<div className="font-normal text-slate-400">{row.model}</div></th>
              {[row.calls,row.failed,row.input,row.cached,row.output].map((n,i) =>
                <td key={i} className="p-3">{i > 1 && !row.measured ? '—' : format(n)}</td>)}
              <td className="p-3">{row.priced}/{row.calls}</td><td className="p-3">{row.priced ? money(row.cost) : '—'}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </>}
      <p className="text-sm text-slate-300">Each tool round may add a provider call. Token estimates use standard rates checked January 2, 2027, including five-minute cache writes. Unpriced models, missing counts, images and Railway hosting are excluded. Check provider invoices for final charges. Customer credits are separate.</p>
    </div>
  </main>
}

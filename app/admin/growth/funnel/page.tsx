import Link from "next/link"
import { redirect } from "next/navigation"

import { FUNNEL_STEPS, GOAL_DAYS, type AppPlatform, type Role, type WeeklyFunnelFilter } from "@/lib/admin-dashboard/weeklyFunnel"
import { FUNNEL_WEEKS, getWeeklyFunnelReport, type WeeklyFunnelReport } from "@/lib/admin-dashboard/WeeklyFunnelService"
import { getAdminAccessState } from "@/lib/adminAuth"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const metadata = { robots: { index: false, follow: false } }

/** The 30-day goal set 2026-12-24: commissioners who import a league and come back the following week. */
const GOAL = 25

const PLATFORMS: { value: AppPlatform | null; label: string }[] = [
  { value: null, label: "Everywhere" },
  { value: "web", label: "Web" },
  { value: "ios_app", label: "iPhone app" },
  { value: "android_app", label: "Android app" },
]
const ROLES: { value: Role | null; label: string }[] = [
  { value: null, label: "Everyone" },
  { value: "commissioner", label: "Commissioners" },
  { value: "player", label: "Players" },
]

const PATH = "/admin/growth/funnel"
const show = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-US"))
const weekLabel = (key: string) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" })

function hrefFor(filter: WeeklyFunnelFilter): string {
  const query = new URLSearchParams()
  if (filter.platform) query.set("on", filter.platform)
  if (filter.role) query.set("who", filter.role)
  if (filter.source) query.set("from", filter.source)
  return query.size ? `${PATH}?${query}` : PATH
}

/** The weekly path from a first visit to a paying commissioner. Counting rules: lib/admin-dashboard/weeklyFunnel.ts. */
export default async function WeeklyFunnelPage(props: { searchParams?: Promise<{ on?: string; who?: string; from?: string }> }) {
  const query = (await props.searchParams) ?? {}
  const gate = await getAdminAccessState()
  if (gate.status === "unauthenticated") redirect(`/admin-login?next=${PATH}`)
  if (gate.status === "forbidden") {
    return (
      <main className="min-h-dvh bg-[#020817] p-8 text-white">
        <p className="text-rose-300">Forbidden — admin access required.</p>
      </main>
    )
  }

  const filter: WeeklyFunnelFilter = {
    platform: PLATFORMS.find((p) => p.value === query.on)?.value ?? null,
    role: ROLES.find((r) => r.value === query.who)?.value ?? null,
    source: query.from || null,
  }
  let data: WeeklyFunnelReport | null = null
  try {
    data = await getWeeklyFunnelReport(filter)
  } catch (err) {
    console.error("[admin/growth/funnel] could not build the report", err)
  }

  return (
    <main className="min-h-dvh bg-[#020817] text-white">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-6 sm:px-6 sm:py-8" data-testid="weekly-funnel">
        <header>
          <Link href="/admin/growth" className="inline-flex min-h-11 items-center text-sm text-cyan-300">← Growth &amp; revenue</Link>
          <h1 className="text-2xl font-black">Weekly funnel</h1>
          <p className="mt-1 text-sm text-white/70">Real people only. Robots, test accounts and your own accounts are left out.</p>
        </header>

        {data ? <Report data={data} filter={filter} /> : (
          <div className="rounded-xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-100" role="alert">
            <p>Could not read the numbers just now.</p>
            <Link href={hrefFor(filter)} className="mt-2 inline-flex min-h-11 items-center font-semibold underline">Try again</Link>
          </div>
        )}
      </div>
    </main>
  )
}

function Report({ data, filter }: { data: WeeklyFunnelReport; filter: WeeklyFunnelFilter }) {
  // Newest first, so a phone shows this week without scrolling.
  const weeks = data.weekKeys.map((key, i) => ({ key, i })).reverse()
  const chosen = data.sources.find((s) => s.key === filter.source)
  // A step nobody could be counted for would only push sign-ups off a phone's screen.
  const counted = FUNNEL_STEPS.filter(({ key }) => data.steps.some((s) => s.key === key && s.total !== null))
  const { cameBack, stillHaveTime } = data.goal

  return (
    <>
      <section className="rounded-2xl border border-violet-400/40 bg-violet-500/10 p-4" data-testid="funnel-goal">
        <h2 className="text-sm font-semibold text-white/80">Commissioners who imported a league and came back the next week</h2>
        <p className="mt-1 text-3xl font-black tabular-nums">{cameBack} <span className="text-lg font-semibold text-white/70">of {GOAL}</span></p>
        <div className="mt-2 h-2 rounded-full bg-white/10" aria-hidden>
          <div className="h-2 rounded-full bg-violet-400" style={{ width: `${Math.min(100, (cameBack / GOAL) * 100)}%` }} />
        </div>
        <p className="mt-2 text-sm text-white/70">
          In the last {GOAL_DAYS} days. {stillHaveTime > 0 ? `${stillHaveTime} more imported in the last two weeks and can still come back.` : "Nobody else has imported in the last two weeks."}
        </p>
      </section>

      <div className="flex flex-col gap-3 sm:flex-row sm:gap-8">
        <Choice name="App or web" options={PLATFORMS} current={filter.platform ?? null} hrefOf={(platform) => hrefFor({ ...filter, platform })} />
        <Choice name="Who" options={ROLES} current={filter.role ?? null} hrefOf={(role) => hrefFor({ ...filter, role })} />
      </div>

      <section aria-labelledby="by-week">
        <div className="flex flex-wrap items-center gap-x-3">
          <h2 id="by-week" className="text-base font-bold">By week{chosen ? ` — ${chosen.label}` : ""}</h2>
          {filter.source ? (
            <Link href={hrefFor({ ...filter, source: null })} className="inline-flex min-h-11 items-center text-sm font-semibold text-cyan-300">Show all sources</Link>
          ) : null}
        </div>
        <Table
          testId="funnel-by-week"
          label="People at each step, by week"
          head={["Step", `${FUNNEL_WEEKS} weeks`, ...weeks.map(({ key }, n) => (n === 0 ? "This week" : weekLabel(key)))]}
          rows={data.steps.map((s) => ({ key: s.key, name: s.label, cells: [s.total, ...weeks.map(({ i }) => s.weeks[i] ?? null)] }))}
        />
      </section>

      <section aria-labelledby="by-source">
        <h2 id="by-source" className="text-base font-bold">By source, last {FUNNEL_WEEKS} weeks</h2>
        {data.sources.length === 0 ? (
          <p className="mt-2 text-sm text-white/70">Nobody matches this choice yet.</p>
        ) : (
          <Table
            testId="funnel-by-source"
            label="People at each step, by where they came from"
            head={["Source", ...counted.map((s) => s.short)]}
            rows={data.sources.map((s) => ({
              key: s.key,
              name: <Link href={hrefFor({ ...filter, source: s.key })} className="-my-2 inline-flex min-h-11 items-center font-semibold text-cyan-300">{s.label}</Link>,
              cells: counted.map(({ key }) => s.counts[key]),
            }))}
          />
        )}
      </section>

      <section className="text-sm text-white/70" aria-labelledby="how">
        <h2 id="how" className="font-semibold text-white">How this is counted</h2>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>A person counts once per step, in the week they first did it. Weeks start on Monday, New York time.</li>
          <li>Source is where they first came from, even if they signed up or paid later on another device.</li>
          <li>Came back means they opened AllFantasy 7 to 13 days after their first import.</li>
          <li>A dash means the step was not being recorded, or cannot be known for this choice. It is not a zero.</li>
          <li>Visits are a minimum: some browsers block tracking.</li>
        </ul>
        {data.truncated ? <p className="mt-2 text-amber-200" role="status">There were too many visits to read them all, so visits are lower than the real number.</p> : null}
      </section>
    </>
  )
}

function Choice<T extends string>({ name, options, current, hrefOf }: {
  name: string
  options: { value: T | null; label: string }[]
  current: T | null
  hrefOf: (value: T | null) => string
}) {
  return (
    <nav aria-label={name}>
      <p className="text-xs font-semibold text-white/70">{name}</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {options.map((o) => (
          <Link
            key={o.label}
            href={hrefOf(o.value)}
            aria-current={o.value === current ? "true" : undefined}
            className={`inline-flex min-h-11 items-center rounded-lg border px-3 text-sm ${o.value === current ? "border-violet-300 bg-violet-500/20 font-semibold text-white" : "border-white/20 text-white/80"}`}
          >
            {o.label}
          </Link>
        ))}
      </div>
    </nav>
  )
}

function Table({ testId, label, head, rows }: {
  testId: string
  label: string
  head: string[]
  rows: { key: string; name: React.ReactNode; cells: (number | null)[] }[]
}) {
  return (
    <div className="mt-2 overflow-x-auto rounded-xl border border-white/10" tabIndex={0} role="region" aria-label={label} data-testid={testId}>
      <table className="w-full text-sm">
        <thead className="text-xs text-white/70">
          <tr>
            {head.map((h, i) => (
              <th key={h} scope="col" className={`whitespace-nowrap px-3 py-2 font-semibold ${i === 0 ? "sticky left-0 bg-[#0b1224] text-left" : "text-right"}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-white/10">
              <th scope="row" className="sticky left-0 min-w-[8.5rem] max-w-[9.5rem] bg-[#0b1224] px-3 py-2 text-left font-normal sm:max-w-none">{r.name}</th>
              {r.cells.map((n, i) => (
                <td key={i} className={`px-3 py-2 text-right ${n ? "text-white" : "text-white/60"}`}>{show(n)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

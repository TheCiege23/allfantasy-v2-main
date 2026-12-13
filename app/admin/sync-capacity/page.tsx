import { redirect } from "next/navigation"
import Link from "next/link"

import { getAdminAccessState } from "@/lib/adminAuth"
import { loadLeagueRowsByPlatform, loadSyncCapacity, type TierStat } from "@/lib/import-os/syncCapacity"
import { loadInviteeImportRate } from "@/lib/import-nudge/inviteeImportRate"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

/**
 * Sync capacity (work order 2026-12-12 §4.6): leagues per platform, the share synced within their
 * tier's target, average sync age, and the invitee import rate (§4.5). The same numbers are checked
 * after every full-lane heartbeat, which emails the owner below 95% (lib/import-os/syncCapacity.ts).
 */

const pct = (n: number | null) => (n == null ? "—" : `${(n * 100).toFixed(1)}%`)
const minutes = (n: number | null) => (n == null ? "—" : n >= 120 ? `${(n / 60).toFixed(1)} h` : `${n} min`)

function Share({ t, alertBelow }: { t: TierStat; alertBelow: number }) {
  const low = t.onTimeShare != null && t.onTimeShare < alertBelow
  return <span className={low ? "font-black text-rose-300" : "font-black text-emerald-300"}>{pct(t.onTimeShare)}</span>
}

function TierRow({ name, t, alertBelow }: { name: string; t: TierStat; alertBelow: number }) {
  return (
    <tr className="border-t border-white/10">
      <td className="py-2 pr-4">{name}</td>
      <td className="py-2 pr-4 tabular-nums">{minutes(t.targetMinutes)}</td>
      <td className="py-2 pr-4 tabular-nums">{t.leagues}</td>
      <td className="py-2 pr-4 tabular-nums">
        <Share t={t} alertBelow={alertBelow} /> <span className="text-white/45">({t.onTime})</span>
      </td>
      <td className="py-2 pr-4 tabular-nums">{minutes(t.avgAgeMinutes)}</td>
      <td className="py-2 tabular-nums">{t.neverSynced}</td>
    </tr>
  )
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
      <h2 className="mb-3 text-[13px] font-black uppercase tracking-[0.16em] text-white/70">{title}</h2>
      {children}
    </section>
  )
}

const TH = "pb-2 pr-4 text-left text-[11px] font-bold uppercase tracking-wider text-white/45"

export default async function SyncCapacityPage() {
  const gate = await getAdminAccessState()
  if (gate.status === "unauthenticated") redirect("/admin-login?next=/admin/sync-capacity")
  if (gate.status === "forbidden") {
    return (
      <main className="min-h-dvh bg-[#020817] p-8 text-white">
        <p className="text-rose-300">Forbidden — admin access required.</p>
      </main>
    )
  }

  const [capacity, leagueRows, invitees] = await Promise.all([
    loadSyncCapacity(),
    loadLeagueRowsByPlatform(),
    loadInviteeImportRate(60).catch(() => null),
  ])
  const alertBelow = capacity.alertBelowShare
  const headroom = capacity.uniqueLeagues / capacity.queueMigrationLeagues

  return (
    <main className="min-h-dvh bg-[#020817] text-white">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black">Sync capacity</h1>
            <p className="mt-1 text-sm text-white/45">
              {capacity.uniqueLeagues.toLocaleString()} unique leagues kept fresh · measured {new Date(capacity.at).toLocaleString()} · alert below{" "}
              {Math.round(alertBelow * 100)}% on time
            </p>
          </div>
          <Link href="/admin" className="text-[12px] text-cyan-300/70 hover:text-cyan-200">
            ← Admin
          </Link>
        </header>

        {capacity.belowTarget ? (
          <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
            On-time syncs are below {Math.round(alertBelow * 100)}%. The owner is emailed at most once every 6 hours while this lasts.
          </p>
        ) : null}

        <Card title="On time, by tier">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={TH}>Tier</th>
                  <th className={TH}>Target</th>
                  <th className={TH}>Leagues</th>
                  <th className={TH}>On time</th>
                  <th className={TH}>Avg age</th>
                  <th className={TH}>Never synced</th>
                </tr>
              </thead>
              <tbody>
                <TierRow name="Every league (full refresh)" t={capacity.full} alertBelow={alertBelow} />
                <TierRow name="Opened in the last 30 min" t={capacity.recent} alertBelow={alertBelow} />
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-white/40">
            The game-day lane (20 minutes around kickoffs) is not measured here yet. A tier under 20 leagues never alerts.
          </p>
        </Card>

        <Card title="Leagues per platform">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={TH}>Platform</th>
                  <th className={TH}>Unique leagues</th>
                  <th className={TH}>On time (full)</th>
                  <th className={TH}>Avg age</th>
                  <th className={TH}>AllFantasy rows</th>
                </tr>
              </thead>
              <tbody>
                {capacity.providers.map((p) => (
                  <tr key={p.provider} className="border-t border-white/10">
                    <td className="py-2 pr-4 capitalize">{p.provider}</td>
                    <td className="py-2 pr-4 tabular-nums">{p.leagues}</td>
                    <td className="py-2 pr-4 tabular-nums">
                      <Share t={p.full} alertBelow={alertBelow} />
                    </td>
                    <td className="py-2 pr-4 tabular-nums">{minutes(p.full.avgAgeMinutes)}</td>
                    <td className="py-2 tabular-nums text-white/60">{leagueRows.find((r) => r.platform.toLowerCase() === p.provider)?.rows ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-white/40">
            A unique league is one external league and season, however many members imported it. AllFantasy rows count one per importing user.
          </p>
        </Card>

        <Card title="Scale readiness">
          <p className="text-sm text-white/70">
            {capacity.uniqueLeagues.toLocaleString()} of {capacity.queueMigrationLeagues.toLocaleString()} unique leagues ({(headroom * 100).toFixed(0)}%). Past that, move
            the sync to the queue-backed worker described in <code className="text-cyan-200">docs/scale/SYNC_WORKER_QUEUE_PLAN.md</code>.
          </p>
        </Card>

        <Card title="Invitees who import within 7 days">
          {invitees ? (
            <p className="text-sm text-white/70">
              <span className="text-xl font-black text-white">{pct(invitees.share)}</span> — {invitees.importedWithin7Days} of {invitees.invitees} people who
              first joined someone else&apos;s league in the last {invitees.windowDays} days (and at least 7 days ago) imported a league of their own within a week.
              Card activity is in analytics under <code className="text-cyan-200">import_nudge_*</code>.
            </p>
          ) : (
            <p className="text-sm text-white/45">Could not load.</p>
          )}
        </Card>
      </div>
    </main>
  )
}

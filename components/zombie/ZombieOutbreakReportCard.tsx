/* eslint-disable @next/next/no-img-element -- static, pre-sized webp art; next/image adds nothing here */
import { outbreakHeroArt, survivorShare, type OutbreakReport } from '@/lib/zombie/outbreakReport'
import { zombieEventArt, zombieEventArtSrcSet, zombieItemArt, zombieRoleArt } from '@/lib/zombie/zombie-visual-system'

function ReportSection({ title, lines, icon }: { title: string; lines: string[]; icon?: string }) {
  if (!lines.length) return null
  return <section className="rounded-xl border border-white/10 bg-black/25 p-3">
    <h4 className="mb-2 flex items-center gap-2 text-sm font-bold text-white">
      {icon && <img width={28} height={28} src={icon} alt="" aria-hidden className="h-7 w-7 shrink-0" />}{title}
    </h4>
    <ul className="min-w-0 space-y-1 text-sm text-slate-200">
      {lines.map((line, i) => <li key={i} className="whitespace-pre-line break-words">{line}</li>)}
    </ul>
  </section>
}

const HORDE_COPY: Record<NonNullable<OutbreakReport['horde']>['status'], { label: string; tone: string }> = {
  spreading: { label: 'Horde spreading', tone: 'border-orange-400/50 bg-orange-500/15 text-orange-200' },
  contained: { label: 'Outbreak contained this week', tone: 'border-lime-300/40 bg-lime-400/10 text-lime-200' },
  takeover: { label: 'Outbreak complete', tone: 'border-fuchsia-400/50 bg-fuchsia-500/15 text-fuchsia-200' },
}

/** The weekly Outbreak Report, rendered in league chat (see RichMessage) and pinned until next week's. */
export function ZombieOutbreakReportCard({ report }: { report: OutbreakReport }) {
  const { week, survivors, zombies, whisperers, infections, revivals, items, combat, danger, roster, extras, prize, corrected } = report
  const share = survivorShare(report)
  const hero = outbreakHeroArt(report)
  const horde = report.horde ? HORDE_COPY[report.horde.status] : null
  const weapons = report.weapons ?? []
  const steals = report.steals ?? []
  // With the v2 weapon list present, the legacy award lines only add the serum awards.
  const otherItems = weapons.length ? items.filter(line => !/knife|axe|bow|gun|bomb/i.test(line)) : items
  return <section aria-label={'Week ' + week + ' Outbreak Report'} className="w-full max-w-2xl min-w-0 overflow-hidden rounded-2xl border border-lime-300/30 bg-[#11101a] text-white shadow-[0_0_40px_rgba(124,58,237,0.18)]" data-testid="zombie-outbreak-report">
    <div className="relative">
      <img src={zombieEventArt(hero, 768)} srcSet={zombieEventArtSrcSet(hero)} sizes="(min-width: 768px) 672px, 100vw" alt="" aria-hidden
        className="h-32 w-full object-cover sm:h-40" loading="lazy" data-testid="outbreak-hero-art" />
      <div className="absolute inset-0 bg-gradient-to-t from-[#11101a] via-[#11101a]/60 to-transparent" />
      <div className="absolute inset-x-3 bottom-2 sm:inset-x-4">
        <p className="text-[11px] font-semibold uppercase tracking-widest text-lime-200/90">
          {[report.leagueName, report.tier, report.sport].filter(Boolean).join(' · ') || 'AllFantasy'}
        </p>
        <h3 className="text-xl font-extrabold tracking-tight drop-shadow sm:text-2xl">Week {week} Outbreak Report{corrected ? ' · Corrected' : ''}</h3>
      </div>
    </div>

    <div className="space-y-3 p-3 sm:p-4">
      <dl className="grid grid-cols-3 gap-1.5">
        {([['Survivors', survivors, 'Survivor'], ['Zombies', zombies, 'Zombie'], ['Whisperers', whisperers, 'Whisperer']] as const).map(([label, count, role]) =>
          <div key={label} className="flex min-w-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-1.5 py-2 sm:gap-2 sm:px-3">
            <img src={zombieRoleArt(role, 64)} width={32} height={32} alt="" aria-hidden className="h-7 w-7 shrink-0 sm:h-8 sm:w-8" />
            <div className="flex min-w-0 flex-col-reverse"><dt className="truncate text-[11px] text-slate-300">{label}</dt><dd className="text-xl font-black text-lime-200">{count}</dd></div>
          </div>)}
      </dl>

      <div aria-label={`Survivors ${share}% vs Horde ${100 - share}%`} role="img" data-testid="outbreak-counter-bar">
        <div className="mb-1 flex justify-between text-[11px] font-semibold"><span className="text-sky-200">Survivors {share}%</span><span className="text-lime-300">Horde {100 - share}%</span></div>
        <div className="flex h-2.5 overflow-hidden rounded-full bg-white/10">
          <div className="bg-gradient-to-r from-sky-400 to-sky-300" style={{ width: share + '%' }} />
          <div className="flex-1 bg-gradient-to-r from-lime-500 to-fuchsia-600" />
        </div>
      </div>

      {horde && <p className={'rounded-lg border px-3 py-2 text-sm font-semibold ' + horde.tone} data-testid="outbreak-horde-status">
        {horde.label}{report.horde?.takeoverWeek ? ` · Week ${report.horde.takeoverWeek}` : ''}
      </p>}

      {report.topScorer && <div className="flex items-center gap-3 rounded-xl border border-amber-300/30 bg-amber-400/10 p-3" data-testid="outbreak-top-scorer">
        <img src={zombieItemArt('serum', 64)} width={40} height={40} alt="" aria-hidden className="h-10 w-10 shrink-0" />
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-200">Top scorer</p>
          <p className="truncate font-bold">{report.topScorer.name}{report.topScorer.points > 0 ? ` · ${report.topScorer.points} pts` : ''}</p>
          {report.topScorer.serum && <p className="text-xs text-amber-100">Awarded a Serum</p>}
        </div>
      </div>}

      <div className="grid gap-2 sm:grid-cols-2">
        <ReportSection title="New infections" lines={infections.length ? infections : ['None this week.']} icon={zombieRoleArt('Zombie', 64)} />
        <ReportSection title="Revivals" lines={revivals.map(name => name + ' · Revived Survivor')} icon={zombieRoleArt('Survivor', 64)} />
        <ReportSection title="Weapons earned" lines={weapons} icon={zombieItemArt('weapon_axe', 64)} />
        <ReportSection title="Items stolen" lines={steals} icon={zombieItemArt('weapon_knife', 64)} />
        <ReportSection title="Items and combat" lines={[...otherItems, ...combat]} icon={zombieItemArt('weapon_bomb', 64)} />
        {report.ambush && <ReportSection title="Ambush" lines={[report.ambush]} icon={zombieRoleArt('Whisperer', 64)} />}
      </div>

      <ReportSection title={'On the Chompin’ Block · Week ' + (week + 1)} lines={danger} icon={zombieRoleArt('Zombie', 64)} />
      {report.nextWeek && <p className="rounded-lg bg-white/5 px-3 py-2 text-sm text-slate-200" data-testid="outbreak-next-week"><span className="font-semibold text-white">Next week: </span>{report.nextWeek}</p>}
      {prize && <p className="whitespace-pre-line text-sm text-amber-100" data-testid="outbreak-prize">{prize}</p>}
      {extras.length > 0 && <ul className="space-y-1 text-sm text-slate-300">{extras.map((line, index) => <li key={index} className="whitespace-pre-line break-words">{line}</li>)}</ul>}
      {!!roster.length && <details className="border-t border-white/10 pt-2"><summary className="min-h-9 cursor-pointer text-sm font-semibold text-sky-200">See all teams</summary><ul className="space-y-1 text-sm text-slate-200">{roster.map((line, index) => <li key={index} className="break-words">{line}</li>)}</ul></details>}
    </div>
  </section>
}

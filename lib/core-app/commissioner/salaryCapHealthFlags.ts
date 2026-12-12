/**
 * The Commissioner Hub's Salary Cap health flags — teams over the cap and contracts ending — in the
 * SAME shape as the flags in ./health.ts, so they rank with them, render in the same list, and become
 * "Needs you" task cards through `buildTaskCards` unchanged.
 *
 * ⚠ ONLY A SALARY CAP LEAGUE WITH A STORED CAP GETS THESE. The caller adds them only when
 * `loadSalaryCapHubHealth` returned a section; every other league's flag list is exactly what it was.
 *
 * The tag window and rollover are status, not problems, so they are in the panel
 * (SalaryCapHealthPanel), not here.
 *
 * Strings live in lib/i18n (commishHub.capHealth.*), English and Spanish. Client-safe: no Prisma.
 */
import { translations } from '@/lib/i18n/translations'
import { interpolateTemplate } from '@/lib/i18n/interpolate'
import { formatCapMoney } from '@/lib/salary-cap/capMoney'
import { overCapTeams, teamsWithExpiring, type SalaryCapHubHealth } from '@/lib/commissioner-hub/salaryCapHubHealth'
import type { HealthFlag, HealthFlagAction } from './health'

const K = 'commishHub.capHealth.'

function capText(language: string | undefined, key: string, vars: Record<string, string | number> = {}): string {
  const lang = language && translations[language] ? language : 'en'
  const raw = translations[lang]?.[K + key] ?? translations.en[K + key] ?? K + key
  return interpolateTemplate(raw, vars)
}

const plural = (language: string | undefined, key: string, n: number, vars: Record<string, string | number> = {}) =>
  capText(language, `${key}.${n === 1 ? 'one' : 'other'}`, { n, ...vars })

function names(list: string[], language: string | undefined, max = 4): string {
  if (list.length <= max) return list.join(', ')
  return capText(language, 'names.more', { shown: list.slice(0, max).join(', '), n: list.length - max })
}

export const capTeamName = (name: string | null, language: string | undefined) => name?.trim() || capText(language, 'panel.unnamed')

/** Teams over this cap year's cap. Bad: a team over the cap cannot add salary until it gets back under. */
export function capOverFlag(cap: SalaryCapHubHealth, action: HealthFlagAction | null, language?: string): HealthFlag {
  const over = overCapTeams(cap)
  return {
    key: 'cap_over',
    label: capText(language, 'over.label'),
    measured: true,
    severity: over.length > 0 ? 'bad' : 'good',
    count: over.length,
    headline:
      over.length === 0
        ? capText(language, 'over.okHeadline', { year: cap.capYear })
        : plural(language, 'over.badHeadline', over.length, { year: cap.capYear }),
    detail:
      over.length === 0
        ? capText(language, 'over.okDetail')
        : capText(language, 'over.badDetail', {
            names: names(over.map((t) => capText(language, 'names.amount', { team: capTeamName(t.teamName, language), amount: formatCapMoney(-t.space) })), language),
          }),
    names: over.map((t) => capTeamName(t.teamName, language)),
    action: over.length > 0 && action ? { ...action, label: capText(language, 'over.action') } : null,
  }
}

/**
 * Contracts whose last season is this one. Only a task once the season is over — that is when they
 * can be tagged or extended, and when the renewal is next. Before then it is a heads-up (good).
 */
export function capExpiringFlag(cap: SalaryCapHubHealth, action: HealthFlagAction | null, language?: string): HealthFlag {
  const teams = teamsWithExpiring(cap)
  const contracts = teams.reduce((n, t) => n + t.expiring, 0)
  const due = cap.window.seasonOver && contracts > 0
  const options = [cap.window.tagOpen ? capText(language, 'expiring.tag') : null, cap.window.extensionsEnabled ? capText(language, 'expiring.extend') : null]
    .filter((x): x is string => Boolean(x))
  return {
    key: 'cap_expiring',
    label: capText(language, 'expiring.label'),
    measured: true,
    severity: due ? 'warn' : 'good',
    count: due ? contracts : 0,
    headline:
      contracts === 0
        ? capText(language, 'expiring.noneHeadline', { year: cap.capYear })
        : plural(language, 'expiring.headline', contracts, { year: cap.capYear }),
    detail:
      contracts === 0
        ? capText(language, 'expiring.noneDetail')
        : [
            capText(language, 'expiring.detail', {
              names: names(teams.map((t) => capText(language, 'names.held', { team: capTeamName(t.teamName, language), n: t.expiring })), language),
            }),
            !cap.window.seasonOver
              ? capText(language, 'expiring.notYet')
              : options.length > 0
                ? capText(language, 'expiring.options', { options: options.join(capText(language, 'expiring.or')) })
                : capText(language, 'expiring.leave'),
          ].join(' '),
    names: teams.map((t) => capTeamName(t.teamName, language)),
    action: due && action ? { ...action, label: capText(language, 'expiring.action') } : null,
  }
}

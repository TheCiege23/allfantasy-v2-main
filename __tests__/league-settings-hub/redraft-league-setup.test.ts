/**
 * Redraft League Setup in Sleeper's layout (owner, 2026-11-28, step 3 of the Settings rebuild): every setting is
 * listed, a setting whose parent is off is shown dimmed (locked), each waiver day is its own picker, and the league
 * has one time zone that the draft, waivers and locks follow.
 */
import { describe, expect, it } from 'vitest'
import {
  buildGeneralGroups,
  buildWaiverGroups,
  dailyScheduleWithDay,
  DAILY_WAIVER_DAY_FIELD_PREFIX,
  type HubGroup,
} from '@/lib/league-settings-hub/hubModel'
import { DAILY_WAIVER_SCHEDULE_SETTINGS_KEY, defaultDailyWaiverSchedule } from '@/lib/waivers/dailyWaiverSchedule'

const rows = (g: HubGroup[]) => g.flatMap((x) => x.rows)
const row = (g: HubGroup[], key: string) => rows(g).find((r) => r.key === key)

describe('Injury Reserve: one switch per status, dimmed with no IR spots', () => {
  it('lists the five statuses as switches under the spots', () => {
    const g = buildGeneralGroups({ league: { irSlots: 2, irAllowOut: true, irAllowDoubtful: false } }, 'redraft')
    const ir = g.find((x) => x.key === 'ir')!.rows.map((r) => r.key)
    expect(ir).toEqual(['irSlots', 'irAllowOut', 'irAllowSuspended', 'irAllowNA', 'irAllowDNR', 'irAllowDoubtful'])
    expect(row(g, 'irAllowOut')).toMatchObject({ indent: true, locked: false, toggle: { field: 'irAllowOut', on: true } })
    expect(row(g, 'irAllowDoubtful')?.toggle).toEqual({ field: 'irAllowDoubtful', on: false })
    expect(row(g, 'irAllow')).toBeUndefined()
  })

  it('locks every status while the league has 0 IR spots', () => {
    const g = buildGeneralGroups({ league: { irSlots: 0 } }, 'redraft')
    for (const k of ['irAllowOut', 'irAllowSuspended', 'irAllowNA', 'irAllowDNR', 'irAllowDoubtful']) expect(row(g, k)?.locked).toBe(true)
  })

  it('other formats keep the one-line summary', () => {
    expect(row(buildGeneralGroups({ league: { irSlots: 2, irAllowOut: true } }, 'keeper'), 'irAllow')?.value).toBe('Out')
  })
})

describe('Miscellaneous: the league time zone, median game and invite rules', () => {
  const g = buildGeneralGroups({ league: { timezone: 'America/Chicago', medianGame: true, overrideInviteCapacity: false, disableInviteLinks: true } }, 'redraft')

  it('is its own group, with the time zone first', () => {
    expect(g.find((x) => x.key === 'misc')?.rows.map((r) => r.key)).toEqual(['timezone', 'median', 'inviteLinks'])
    // The median moved here from League Setup, as Sleeper places it.
    expect(g.find((x) => x.key === 'setup')?.rows.some((r) => r.key === 'median')).toBe(false)
  })

  it('the time zone is a picker that saves the league `timezone` and keeps an unlisted zone', () => {
    expect(row(g, 'timezone')).toMatchObject({ value: 'Central (CT)', edit: { field: 'timezone', current: 'America/Chicago' } })
    const odd = buildGeneralGroups({ league: { timezone: 'Asia/Tokyo' } }, 'redraft')
    expect(row(odd, 'timezone')?.value).toBe('Asia/Tokyo')
    expect(row(odd, 'timezone')?.edit?.choices.some((c) => c.value === 'Asia/Tokyo')).toBe(true)
  })

  it('median and invite rules are switches on their own league columns', () => {
    expect(row(g, 'median')?.toggle).toEqual({ field: 'medianGame', on: true })
    // "Override League Invite Capacity" saved and nothing obeyed it, so it is not offered.
    expect(row(g, 'inviteCap')).toBeUndefined()
    expect(row(g, 'inviteLinks')?.toggle).toEqual({ field: 'disableInviteLinks', on: true })
  })

  it('other formats have no Miscellaneous group', () => {
    expect(buildGeneralGroups({ league: { timezone: 'America/Chicago' } }, 'dynasty').some((x) => x.key === 'misc')).toBe(false)
  })
})

describe('Waivers: everything listed, dependants dimmed until their parent is on', () => {
  it('FAAB budget and min bid are listed but locked off FAAB, live on FAAB', () => {
    const rolling = buildWaiverGroups({ league: { waiverType: 'rolling', waiverBudget: 100, waiverMinBid: 0 } }, 'redraft')
    expect(row(rolling, 'budget')?.locked).toBe(true)
    expect(row(rolling, 'minBid')?.locked).toBe(true)
    const faab = buildWaiverGroups({ league: { waiverType: 'faab', waiverBudget: 100, waiverMinBid: 0 } }, 'redraft')
    expect(row(faab, 'budget')?.locked).toBe(false)
  })

  it('with custom daily waivers off, the time and all seven days are listed and locked', () => {
    const g = buildWaiverGroups({ league: { waiverType: 'faab', customDailyWaivers: false } }, 'redraft')
    const keys = ['process', 'scheduleHead', 'day-mon', 'day-tue', 'day-wed', 'day-thu', 'day-fri', 'day-sat', 'day-sun']
    for (const k of keys) expect(row(g, k)?.locked).toBe(true)
  })

  it('with them on, each day is its own picker of the four Sleeper modes', () => {
    const schedule = { ...defaultDailyWaiverSchedule(), enabled: true, days: { ...defaultDailyWaiverSchedule().days, mon: 'waivers' as const } }
    const g = buildWaiverGroups({ league: { waiverType: 'faab', customDailyWaivers: true }, settingsSnapshot: { [DAILY_WAIVER_SCHEDULE_SETTINGS_KEY]: schedule } }, 'redraft')
    const mon = row(g, 'day-mon')!
    expect(mon).toMatchObject({ value: 'Waivers', locked: false, edit: { field: `${DAILY_WAIVER_DAY_FIELD_PREFIX}mon`, current: 'waivers' } })
    expect(mon.edit!.choices.map((c) => c.label)).toEqual(['Waivers', 'Waivers to FA', 'Free Agency', 'Locked'])
    expect(row(g, 'day-sun')?.value).toBe('Locked')
  })

  it('a day change rewrites only that day of the stored schedule, and refuses when the schedule is off', () => {
    const schedule = { ...defaultDailyWaiverSchedule(), enabled: true }
    const snap = { [DAILY_WAIVER_SCHEDULE_SETTINGS_KEY]: schedule }
    const next = dailyScheduleWithDay(snap, 'tue', 'locked')!
    expect(next.days).toEqual({ ...schedule.days, tue: 'locked' })
    expect(next.processHour).toBe(schedule.processHour)
    expect(dailyScheduleWithDay({ [DAILY_WAIVER_SCHEDULE_SETTINGS_KEY]: { ...schedule, enabled: false } }, 'tue', 'locked')).toBeNull()
    expect(dailyScheduleWithDay(snap, 'funday', 'locked')).toBeNull()
    expect(dailyScheduleWithDay(snap, 'tue', 'not-a-mode')).toBeNull()
  })
})

describe('custom daily waivers ON with no stored schedule (a league switched on by the old flag)', () => {
  it('lists the default days live, not dimmed under a switch that reads ON', () => {
    const g = buildWaiverGroups({ league: { waiverType: 'faab', customDailyWaivers: true } }, 'redraft')
    expect(row(g, 'day-mon')).toMatchObject({ locked: false, value: 'Free Agency' })
    expect(row(g, 'day-wed')?.value).toBe('Waivers to FA')
    expect(row(g, 'process')?.locked).toBe(false)
  })

  it('a day change then writes the default schedule, enabled, with that day changed', () => {
    const next = dailyScheduleWithDay({}, 'mon', 'waivers', true)!
    expect(next).toEqual({ ...defaultDailyWaiverSchedule(), enabled: true, days: { ...defaultDailyWaiverSchedule().days, mon: 'waivers' } })
    expect(dailyScheduleWithDay({}, 'mon', 'waivers', false)).toBeNull()
  })
})

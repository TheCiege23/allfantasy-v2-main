import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ prior: vi.fn(), save: vi.fn(), sweep: vi.fn(), pools: vi.fn(), series: vi.fn(), update: vi.fn(), upsert: vi.fn(), previousSchedule: vi.fn(), results: vi.fn(), scheduleUpdate: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: { playoffBracketChallenge: { findMany: mocks.pools }, playoffBracketSeries: { findMany: mocks.series }, $transaction: async (fn: any) => fn({ playoffBracketSeries: { updateMany: mocks.update }, sportsDataCache: { create: mocks.upsert, updateMany: mocks.scheduleUpdate } }) } }))
vi.mock("@/lib/playoffs/cfpSeedAdmin", () => ({ saveCfpSeedsAndApply: mocks.save }))
vi.mock("@/lib/playoffs/playoffSeeding", () => ({ applyPlayoffSeedsToChallenges: mocks.sweep }))
vi.mock("@/lib/playoffs/cfpSeeds", async (load) => ({ ...(await load<typeof import("@/lib/playoffs/cfpSeeds")>()), readCfpSeeds: mocks.prior }))
vi.mock("@/lib/playoffs/singleGameSchedule", async (load) => ({ ...(await load<typeof import("@/lib/playoffs/singleGameSchedule")>()), readSingleGameSchedule: mocks.previousSchedule }))
vi.mock("@/lib/playoffs/syncCfpOfficialResults", () => ({ syncCfpOfficialResults: mocks.results }))

import { parseOfficialCfpField, syncCfpOfficialField } from "@/lib/playoffs/syncCfpOfficialField"

const teams = ["Oregon", "Georgia", "Boise State", "Arizona State", "Texas", "Penn State", "Notre Dame", "Ohio State", "Tennessee", "Indiana", "SMU", "Clemson"]
const game = (id: number, slots: any[]) => ({ id, slots, startDate: "2099-01-01T00:00:00.000Z", bowlName: `CFP game ${id}` })
const seed = (n: number) => ({ seed: n })
const source = (id: number) => ({ source: { matchupId: id } })
const field = { season: 2024, competition: "cfp", status: "selected", teamCount: 12,
  participants: teams.map((school, i) => ({ seed: i + 1, team: { school } })).reverse(), rounds: [
    { code: "first_round", matchups: [game(2,[seed(5),seed(12)]),game(1,[seed(8),seed(9)]),game(4,[seed(6),seed(11)]),game(3,[seed(7),seed(10)])] },
    { code: "quarterfinal", matchups: [game(5,[seed(1),source(1)]),game(6,[seed(4),source(2)]),game(7,[seed(2),source(3)]),game(8,[seed(3),source(4)])] },
    { code: "semifinal", matchups: [game(9,[source(5),source(6)]),game(10,[source(7),source(8)])] },
    { code: "championship", matchups: [game(11,[source(9),source(10)])] },
  ] }

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers().setSystemTime(new Date("2024-12-08T18:00:00Z"))
  vi.stubEnv("CFBD_API_KEY", "test-only")
  mocks.prior.mockResolvedValue(null)
  mocks.save.mockResolvedValue({ ok: true, sweep: { errors: [] } })
  mocks.pools.mockResolvedValue([{ id: "one" }])
  mocks.series.mockResolvedValue([])
  mocks.previousSchedule.mockResolvedValue(null)
  mocks.sweep.mockResolvedValue({ errors: [] })
  mocks.scheduleUpdate.mockResolvedValue({ count: 1 })
  mocks.results.mockResolvedValue({ published: 0, failures: 0 })
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response(JSON.stringify(field), { status: 200 })))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe("official CFP field sync", () => {
  it("does not consume provider requests during the regular season", async () => {
    expect(await syncCfpOfficialField({ season: 2026, apply: true, now: new Date("2026-11-08T12:00:00Z") })).toMatchObject({ status: "before-selection-window", ok: true })
    expect(fetch).not.toHaveBeenCalled()
  })
  it("uses playoff seeds rather than ranking order and requires a complete selected field", () => {
    expect(parseOfficialCfpField(field, 2024)).toEqual(teams)
    expect(parseOfficialCfpField({ ...field, status: "scheduled" }, 2024)).toBeNull()
    expect(parseOfficialCfpField({ ...field, participants: field.participants.slice(1) }, 2024)).toBeNull()
    expect(parseOfficialCfpField({ ...field, participants: [...field.participants.slice(0, 11), field.participants[0]] }, 2024)).toBeNull()
    expect(parseOfficialCfpField(field, 2025)).toBeNull()
  })
  it("does not write before selection or during a preview", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ status: "scheduled" })))
    expect(await syncCfpOfficialField({ season: 2024, apply: true })).toMatchObject({ status: "not-selected", ok: true })
    expect(await syncCfpOfficialField({ season: 2024, apply: false })).toMatchObject({ status: "verified-preview", ok: true })
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it("publishes a validated field and retries missed pools without rewriting an existing field", async () => {
    expect(await syncCfpOfficialField({ season: 2024, apply: true })).toMatchObject({ status: "published", ok: true })
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cacheKey: "NCAAF:cfp_seeds:2024", data: expect.objectContaining({ seeds: teams }) }) }))
    mocks.prior.mockResolvedValue({ seeds: teams })
    expect(await syncCfpOfficialField({ season: 2024, apply: true })).toMatchObject({ status: "current", ok: true })
    expect(mocks.sweep).toHaveBeenCalledWith(["one"])
  })
  it("does not change an existing conflicting field", async () => {
    mocks.prior.mockResolvedValue({ seeds: [...teams].reverse() })
    expect(await syncCfpOfficialField({ season: 2024, apply: true })).toMatchObject({ status: "field-conflict", ok: false })
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(mocks.sweep).not.toHaveBeenCalled()
  })
  it("rejects a bracket whose official paths differ from the app's board", async () => {
    const bad = structuredClone(field)
    bad.rounds[1].matchups[0].slots = [seed(1), source(2)]
    vi.mocked(fetch).mockImplementationOnce(async () => new Response(JSON.stringify(bad)))
    expect(await syncCfpOfficialField({ season: 2024, apply: true })).toMatchObject({ status: "unsupported-or-incomplete-bracket", ok: false })
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it("preserves existing seeded teams when they conflict with the provider field", async () => {
    mocks.series.mockResolvedValue([{ seriesNumber: 1, startsAt: null, status: "scheduled", homeTeamName: "Another school", awayTeamName: "CFP9" }])
    expect(await syncCfpOfficialField({ season: 2024, apply: true })).toMatchObject({ status: "schedule-conflict", ok: false })
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })
  it.each([500, 502, 503, 504, 429, 408])("treats a provider HTTP %i as the provider not answering, to be asked again next run", async (status) => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("upstream trouble", { status }))
    expect(await syncCfpOfficialField({ season: 2024, apply: true })).toEqual({ status: "provider-unavailable", ok: false, httpStatus: status })
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it.each([400, 401, 403])("still reports a provider HTTP %i as an error that needs a person", async (status) => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("rejected", { status }))
    expect(await syncCfpOfficialField({ season: 2024, apply: true })).toEqual({ status: "provider-error", ok: false, httpStatus: status })
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it("reports a dropped connection as the provider not answering", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error("connect timeout"))
    expect(await syncCfpOfficialField({ season: 2024, apply: true })).toEqual({ status: "provider-unavailable", ok: false })
  })
  it("keeps a manually published schedule when its start times disagree", async () => {
    mocks.previousSchedule.mockResolvedValue({ games: [{ startsAt: "2098-12-31T00:00:00.000Z" }], enteredByUserId: "admin" })
    expect(await syncCfpOfficialField({ season: 2024, apply: true })).toMatchObject({ status: "schedule-conflict", ok: false })
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  // 2027-01-01: rain moved the Rose Bowl from Friday evening to Saturday afternoon.
  describe("when a game is postponed", () => {
    const ROSE = 7, OLD = "2024-12-22T01:00:00.000Z", NEW = "2024-12-22T21:00:00.000Z"
    /** Games 1-4 were played two days ago; the quarterfinals and later rounds are still to come. */
    const kickoff = (id: number) => id <= 4 ? "2024-12-20T01:00:00.000Z" : id === ROSE ? OLD : "2024-12-31T01:00:00.000Z"
    const payload = (times: Record<number, string>) => ({ ...field, status: "in_progress", rounds: field.rounds.map(round => ({
      ...round, matchups: round.matchups.map(row => ({ ...row, startDate: times[row.id] ?? kickoff(row.id) })) })) })
    const published = (enteredByUserId: string | null = null) => ({ sport: "ncaaf", season: 2024, enteredAt: "2024-12-08T18:00:00.000Z", enteredByUserId,
      games: Array.from({ length: 11 }, (_, i) => ({ seriesNumber: i + 1, startsAt: kickoff(i + 1), label: `CFP game ${i + 1}`, venue: "Venue TBA", location: "Location TBA" })) })
    const roseRow = (over = {}) => ({ seriesNumber: ROSE, startsAt: new Date(OLD), status: "scheduled", homeTeamName: teams[1], awayTeamName: "", ...over })
    const providerSays = (times: Record<number, string> = {}) =>
      vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify(payload(times))))

    beforeEach(() => {
      vi.setSystemTime(new Date("2024-12-21T19:15:00Z"))
      vi.spyOn(console, "info").mockImplementation(() => {})
      mocks.prior.mockResolvedValue({ seeds: teams })
      mocks.previousSchedule.mockResolvedValue(published())
      mocks.series.mockResolvedValue([roseRow()])
    })
    afterEach(() => { vi.mocked(console.info).mockRestore() })

    const expectRefused = async () => {
      const result = await syncCfpOfficialField({ season: 2024, apply: true })
      expect(result).toMatchObject({ status: "schedule-conflict", ok: false })
      expect(mocks.scheduleUpdate).not.toHaveBeenCalled()
      expect(mocks.update).not.toHaveBeenCalled()
      return result
    }

    it("moves the kickoff in the schedule and every pool, and still publishes the other results", async () => {
      providerSays({ [ROSE]: NEW })
      expect(await syncCfpOfficialField({ season: 2024, apply: true })).toMatchObject({ status: "current", ok: true })
      const saved = mocks.scheduleUpdate.mock.calls[0][0].data.data.games
      expect(saved.find((row: any) => row.seriesNumber === ROSE).startsAt).toBe(NEW)
      expect(saved.filter((row: any) => row.startsAt !== kickoff(row.seriesNumber))).toHaveLength(1)
      expect(mocks.update).toHaveBeenCalledWith({ where: { challengeId: { in: ["one"] }, seriesNumber: ROSE, startsAt: new Date(OLD) }, data: { startsAt: new Date(NEW) } })
      expect(mocks.results).toHaveBeenCalledTimes(1)
    })
    it("leaves the schedule alone when no kickoff moved", async () => {
      providerSays()
      expect(await syncCfpOfficialField({ season: 2024, apply: true })).toMatchObject({ status: "current", ok: true })
      expect(mocks.scheduleUpdate).not.toHaveBeenCalled()
    })
    it("keeps an admin's schedule, and says which game moved", async () => {
      mocks.previousSchedule.mockResolvedValue(published("admin"))
      providerSays({ [ROSE]: NEW })
      expect(await expectRefused()).toMatchObject({ moved: [{ seriesNumber: ROSE, from: OLD, to: NEW }] })
    })
    it("refuses a move that would reopen picks after the first kickoff", async () => {
      const later = "2024-12-23T01:00:00.000Z"
      providerSays({ 1: later, 2: later, 3: later, 4: later })
      await expectRefused()
    })
    it("refuses a move of more than a week", async () => {
      providerSays({ [ROSE]: "2025-01-20T01:00:00.000Z" })
      await expectRefused()
    })
    it("refuses to move a game that already has a final into the future", async () => {
      mocks.series.mockResolvedValue([roseRow({ status: "final" })])
      providerSays({ [ROSE]: NEW })
      await expectRefused()
    })
    it("refuses when a pool holds a third kickoff time", async () => {
      mocks.series.mockResolvedValue([roseRow({ startsAt: new Date("2024-12-22T05:00:00.000Z") })])
      providerSays({ [ROSE]: NEW })
      await expectRefused()
    })
  })
})

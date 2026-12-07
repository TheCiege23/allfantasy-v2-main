import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import BracketExperienceHub from "@/components/brackets/BracketExperienceHub"
import type { PlayoffChallengeView } from "@/lib/playoffs/types"
const getView = vi.hoisted(() => vi.fn())
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: any) => <a href={href} {...props}>{children}</a> }))
vi.mock("@/lib/playoffs/playoffClientApi", () => ({ getPlayoffBracketViewClient: getView, createPlayoffBracketEntryClient: vi.fn() }))
vi.mock("@/components/brackets/playoffs/MlbBracketBoard", () => ({ default: ({ view, actions }: any) => <div data-testid="owned-board">{view.challenge.name}{actions}</div> }))

const ownLeague = { challengeId: "mine", name: "Our Saturday Crew", sport: "ncaaf", seasonYear: 2026 }
const ownedView = {
  challenge: { id: "mine", name: "Our Saturday Crew", sport: "ncaaf", seasonYear: 2026, inviteCode: "MYCREW", ownerUserId: "me", status: "open", isTestMode: false, createdAt: "", updatedAt: "" },
  activeEntry: { id: "entry", name: "My real bracket", userId: "me", pickCount: 4, isComplete: true, rank: 2, createdAt: "" },
  entries: [{ id: "entry", name: "My real bracket", userId: "me", rank: 2, totalScore: 7, potentialTotal: 20, finalizedAt: "2026-10-30T00:00:00Z", isComplete: true, pickCount: 4, createdAt: "" }], participants: [], series: [], picks: [], rounds: [],
} satisfies PlayoffChallengeView

/** CFP first, as the hub orders it in December. Most of these tests were written against that order. */
const CFP_FIRST = [
  { tournament: "ncaaf" as const, live: true, season: 2026, opensAt: "2026-12-01T00:00:00.000Z" },
  { tournament: "nfl" as const, live: false, season: 2026, opensAt: "2027-01-01T00:00:00.000Z" },
  { tournament: "nba_cup" as const, live: false, season: 2027, opensAt: "2027-10-20T00:00:00.000Z" },
]
/** The order on 1 November: the NBA Cup is being played. */
const CUP_FIRST = [
  { tournament: "nba_cup" as const, live: true, season: 2026, opensAt: "2026-10-20T00:00:00.000Z" },
  { tournament: "ncaaf" as const, live: false, season: 2026, opensAt: "2026-12-01T00:00:00.000Z" },
  { tournament: "nfl" as const, live: false, season: 2026, opensAt: "2027-01-01T00:00:00.000Z" },
]

beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 }))) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("approved bracket experience workspace", () => {
  it("renders an honest public format preview and working creation links", async () => {
    render(<BracketExperienceHub language="en" season={2026} tournaments={CFP_FIRST} />)
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Own the bracket.Win the league.")
    expect(await screen.findByText("Bracket preview")).toBeInTheDocument()
    expect(screen.getByText("Not ranked yet")).toBeInTheDocument()
    expect(screen.getAllByRole("link", { name: /Create Bracket League/ })[0]).toHaveAttribute("href", "/brackets/leagues/new?sport=NCAAF&challengeType=playoff_challenge")
    expect(screen.getByRole("link", { name: "My Brackets" })).toHaveAttribute("href", "/brackets/my")
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/brackets/playoffs?sport=ncaaf", expect.objectContaining({ cache: "no-store" })))
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })
  it("switches to NBA Cup with remaining-game rules and the correct creation target", async () => {
    render(<BracketExperienceHub language="en" season={2026} tournaments={CFP_FIRST} />)
    fireEvent.click(screen.getByRole("button", { name: "NBA Cup" }))
    expect(screen.getByText("30 teams · Group Play + 8-team knockout")).toBeInTheDocument()
    expect(screen.getAllByRole("link", { name: /Create Bracket League/ })[0]).toHaveAttribute("href", expect.stringContaining("sport=NBA_CUP"))
    fireEvent.click(screen.getByRole("button", { name: "Rules & Scoring" }))
    expect(screen.getByText(/Missed games earn zero/)).toBeInTheDocument()
    expect(screen.getAllByText("Group Play").length).toBeGreaterThan(0)
  })
  it("loads only the selected season and sport and displays actual saved picks and rank", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ challenges: [ownLeague, { ...ownLeague, challengeId: "old", seasonYear: 2025 }, { ...ownLeague, challengeId: "other-sport", sport: "nba_cup" }] }), { status: 200 }))
    getView.mockResolvedValue(ownedView)
    render(<BracketExperienceHub language="en" season={2026} tournaments={CFP_FIRST} />)
    await screen.findByTestId("owned-board")
    expect(getView).toHaveBeenCalledExactlyOnceWith("mine")
    expect(screen.getByText("4 picks saved")).toBeInTheDocument()
    expect(screen.getByText("#2")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Review & finalize/ })).toHaveAttribute("href", "/brackets/leagues/mine/entries/entry")
  })
  it("does not offer an unusable invite when a private-pool member has no invite code", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ challenges: [ownLeague] }), { status: 200 }))
    getView.mockResolvedValue({ ...ownedView, challenge: { ...ownedView.challenge, inviteCode: "", ownerUserId: "someone-else" } })
    render(<BracketExperienceHub language="en" season={2026} tournaments={CFP_FIRST} />)
    await screen.findByTestId("owned-board")
    expect(screen.queryByRole("button", { name: /Share invite link/i })).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: /League dashboard/i })).toBeInTheDocument()
  })
  it("distinguishes saved picks from a finalized NBA Cup bracket and explains missing draft entries", async () => {
    const cup = { ...ownLeague, sport: "nba_cup" }
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ challenges: [cup] }), { status: 200 }))
    getView.mockResolvedValue({
      ...ownedView,
      challenge: { ...ownedView.challenge, sport: "nba_cup" },
      activeEntry: { ...ownedView.activeEntry, finalizedAt: null, pickCount: 9 },
      entries: [
        { ...ownedView.entries[0], finalizedAt: null, pickCount: 9 },
        { ...ownedView.entries[0], id: "friend", finalizedAt: null, pickCount: 50 },
      ],
    })
    render(<BracketExperienceHub language="en" season={2026} tournaments={CUP_FIRST} />)
    const status = await screen.findByTestId("bracket-finalization-status")
    expect(status).toHaveTextContent("Picks saved — bracket not finalized")
    expect(status).toHaveTextContent("Saved picks alone do not enter the standings")
    expect(screen.getAllByText(/2 saved bracket\(s\) are not in the standings/).length).toBeGreaterThan(0)
    expect(screen.getByRole("link", { name: /Review & finalize/ })).toHaveAttribute("href", "/brackets/leagues/mine/entries/entry")
  })
  it("reports NBA Cup finalization only when the entry has a recorded timestamp", async () => {
    const cup = { ...ownLeague, sport: "nba_cup" }
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ challenges: [cup] }), { status: 200 }))
    getView.mockResolvedValue({
      ...ownedView,
      challenge: { ...ownedView.challenge, sport: "nba_cup" },
      activeEntry: { ...ownedView.activeEntry, finalizedAt: "2026-10-30T00:00:00Z" },
    })
    render(<BracketExperienceHub language="en" season={2026} tournaments={CUP_FIRST} />)
    expect(await screen.findByTestId("bracket-finalization-status")).toHaveTextContent("Bracket finalized")
    expect(screen.getByTestId("bracket-finalization-status")).toHaveTextContent("This bracket is finalized for standings")
  })
  it("exposes a retry when the API fails and never substitutes sample scores", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("{}", { status: 503 }))
    render(<BracketExperienceHub language="en" season={2026} tournaments={CFP_FIRST} />)
    expect(await screen.findByRole("alert")).toHaveTextContent("Your leagues could not load")
    expect(screen.queryByTestId("owned-board")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument()
  })
  it("renders Spanish copy and keeps the capacity and no-gambling boundary visible", async () => {
    render(<BracketExperienceHub language="es" season={2026} tournaments={CFP_FIRST} />)
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Domina el cuadro.")
    expect(screen.getByText("1 gratis · 5 con AF Pro")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Mis cuadros" })).toHaveAttribute("href", "/brackets/my")
    expect(screen.getByText(/AllFantasy no ofrece premios/)).toBeInTheDocument()
  })

  it("leads with the live tournament, then the next to open, and draws the bracket as two halves meeting at the final", async () => {
    render(<BracketExperienceHub language="en" tournaments={CUP_FIRST} />)
    const tabs = screen.getByRole("group", { name: "Tournament" }).querySelectorAll("button")
    expect([...tabs].map((tab) => tab.textContent)).toEqual(["NBA Cup", "College Football Playoff", "NFL Playoffs"])
    expect(tabs[0]).toHaveAttribute("aria-pressed", "true")
    expect(tabs[0]).toHaveAttribute("data-live", "true")
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/brackets/playoffs?sport=nba_cup", expect.anything()))
    const funnel = screen.getByTestId("bracket-funnel")
    expect(funnel.querySelectorAll('.af-fn-game[data-side="left"]').length).toBeGreaterThan(0)
    expect(funnel.querySelectorAll('.af-fn-game[data-side="right"]').length).toBeGreaterThan(0)
    expect(funnel.querySelectorAll('.af-fn-game[data-side="final"]')).toHaveLength(1)
    expect(screen.getByText("Live now")).toBeInTheDocument()
  })
  it("offers NFL playoff pools on the NFL tab, with the AFC and NFC halves meeting at the Super Bowl", async () => {
    render(<BracketExperienceHub language="en" tournaments={CUP_FIRST} />)
    fireEvent.click(screen.getByRole("button", { name: "NFL Playoffs" }))
    expect(screen.getByText("14 teams · 13 games")).toBeInTheDocument()
    expect(screen.getByText("First Wild Card kickoff")).toBeInTheDocument()
    expect(screen.getByText("Picks open when the field is set in January. Every round is picked up front.")).toBeInTheDocument()
    expect(screen.getAllByRole("link", { name: /Create Bracket League/ })[0]).toHaveAttribute("href", "/brackets/leagues/new?sport=NFL&challengeType=playoff_challenge")
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/brackets/playoffs?sport=nfl", expect.anything()))
    const funnel = screen.getByTestId("bracket-funnel")
    // 3 Wild Card games, 2 divisional and 1 conference game a side, then the Super Bowl.
    expect(funnel.querySelectorAll('.af-fn-game[data-side="left"]')).toHaveLength(6)
    expect(funnel.querySelectorAll('.af-fn-game[data-side="right"]')).toHaveLength(6)
    expect(funnel.querySelector(".af-fn-sides")?.textContent).toBe("AFCNFC")
    expect(screen.getAllByText("Super Bowl").length).toBeGreaterThan(0)
    // The 1 seed's opponent is decided by the reseeding — one such slot per conference.
    expect(screen.getAllByText("Lowest seed").length).toBe(2)
  })
})

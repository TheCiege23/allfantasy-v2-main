// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render } from "@testing-library/react"

const initMock = vi.hoisted(() => vi.fn())

vi.mock("posthog-js", () => ({ default: { init: initMock } }))
vi.mock("posthog-js/react", () => ({
  PostHogProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null, status: "unauthenticated" }) }))

import { PHProvider } from "@/components/providers/PostHogProvider"

/**
 * Session recording is ON in the PostHog project, with console-log capture ON. Since
 * PR #1243 the remote config actually loads, so the project setting takes effect. The
 * client value wins over it (posthog-js: client ?? server), and it must be false: a
 * replay would otherwise carry whatever the app logs to a third party.
 */
describe("PHProvider posthog.init", () => {
  // PostHog starts once the page has loaded and the browser is idle (lib/analytics/posthogDeferredStart).
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    initMock.mockReset()
  })

  it.each([
    ["AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", true],
    ["AppleWebKit/605.1.15 CriOS/130.0 Mobile Safari/604.1", true],
    ["AppleWebKit/537.36 Chrome/132.0 Safari/537.36", false],
    ["Gecko/20100101 Firefox/134.0", false],
  ])("selects replay event compression for %s", (ua, webkit) => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(ua)
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test")
    render(<PHProvider>child</PHProvider>)
    vi.advanceTimersByTime(10)
    const [, config] = initMock.mock.calls[0]
    expect(config.session_recording?.compress_events).toBe(webkit ? false : undefined)
    expect(config.enable_recording_console_log).toBe(false)
    expect(config.capture_exceptions).toBe(true)
  })

  it("turns console-log capture off for session recordings, and keeps the /ingest proxy", () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test")
    render(<PHProvider>child</PHProvider>)
    vi.advanceTimersByTime(10)

    expect(initMock).toHaveBeenCalledTimes(1)
    const [token, config] = initMock.mock.calls[0]
    expect(token).toBe("phc_test")
    expect(config.enable_recording_console_log).toBe(false)
    expect(config.api_host).toBe("/ingest")
    expect(config.capture_exceptions).toBe(true)
  })

  it("labels every event with the platform once PostHog has loaded", () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test")
    render(<PHProvider>child</PHProvider>)
    vi.advanceTimersByTime(10)

    const [, config] = initMock.mock.calls[0]
    const register = vi.fn()
    config.loaded({ register })
    expect(register).toHaveBeenCalledWith({ app_platform: "web" })
  })

  it("starts recording, surveys, chat and dead clicks off, and turns them on at the first interaction", () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test")
    render(<PHProvider>child</PHProvider>)
    vi.advanceTimersByTime(10)

    const [, config] = initMock.mock.calls[0]
    expect(config.disable_session_recording).toBe(true)
    expect(config.disable_surveys).toBe(true)
    expect(config.disable_conversations).toBe(true)
    expect(config.capture_dead_clicks).toBe(false)

    const ph = { register: vi.fn(), config: { capture_dead_clicks: false }, set_config: vi.fn() }
    config.loaded(ph)
    expect(ph.set_config).not.toHaveBeenCalled()
    window.dispatchEvent(new Event("pointerdown"))
    expect(ph.set_config).toHaveBeenCalledWith({
      disable_session_recording: false,
      disable_surveys: false,
      disable_conversations: false,
    })
    expect("capture_dead_clicks" in ph.config).toBe(false)
  })

  it("does not initialise without a token", () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "")
    render(<PHProvider>child</PHProvider>)
    vi.advanceTimersByTime(10)
    expect(initMock).not.toHaveBeenCalled()
  })
})

import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
const mocks = vi.hoisted(() => ({ send: vi.fn(), upsert: vi.fn() }))
vi.mock("@/lib/resend-client", () => ({
  getResendClient: () => ({ client: { emails: { send: mocks.send } }, fromEmail: "AllFantasy <hello@allfantasy.ai>" }),
}))
vi.mock("@/lib/prisma", () => ({ prisma: { emailPreference: { upsert: mocks.upsert } } }))

import { MARKETING_POSTAL_ADDRESS, renderMarketingEmail } from "@/lib/email/marketingLayout"
import { WIN_BACK_DRAFT } from "@/lib/email/winBackDraft"

const UNSUBSCRIBE = "https://www.allfantasy.ai/api/email/unsubscribe?token=abc"
const render = (bodyText: string) => renderMarketingEmail({ bodyText, unsubscribeUrl: UNSUBSCRIBE })

describe("renderMarketingEmail", () => {
  it("turns a [label](https link) line into a button, and says the same thing in the text version", () => {
    const { html, text } = render("Hi there.\n\n[Import my league](https://www.allfantasy.ai/import?a=1&b=2)\n\nGuap")
    expect(html).toContain('<a href="https://www.allfantasy.ai/import?a=1&amp;b=2" style="display:inline-block')
    expect(html).toContain(">Import my league</a>")
    expect(html).not.toContain("[Import my league]")
    expect(text).toContain("Import my league: https://www.allfantasy.ai/import?a=1&b=2")
  })

  it("leaves anything else as words, so a bad link or a script never becomes one", () => {
    const { html } = render("[Go](javascript:alert(1))\n\n[Go](http://example.com)\n\n<script>x</script>\n\nSee [this](https://a.co) now")
    expect(html.match(/<a /g)).toHaveLength(1) // only the unsubscribe link
    expect(html).toContain("&lt;script&gt;")
  })

  it("always ends with the mailing address and a working unsubscribe link, in both versions", () => {
    const { html, text } = render("Hello.")
    expect(html).toContain(MARKETING_POSTAL_ADDRESS)
    expect(html).toContain(`<a href="${UNSUBSCRIBE}"`)
    expect(text).toContain(MARKETING_POSTAL_ADDRESS)
    expect(text).toContain(UNSUBSCRIBE)
  })
})

describe("the win-back draft", () => {
  it("is under 90 words with exactly one button, and has no banned wording", () => {
    const copy = WIN_BACK_DRAFT.body.replace(/\(https:[^)]+\)/, "")
    expect(copy.split(/\s+/).filter(Boolean).length).toBeLessThan(90)
    expect(copy).not.toMatch(/\bAI\b|\bbets?\b|gambl|\bodds\b/i)
    const { html } = render(WIN_BACK_DRAFT.body)
    expect(html.match(/display:inline-block/g)).toHaveLength(1)
  })
})

describe("sendMarketingEmail and one-click unsubscribe", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv("EMAIL_UNSUBSCRIBE_SECRET", "test-only-secret")
    mocks.send.mockResolvedValue({ data: { id: "email_1" }, error: null })
  })

  it("sends both versions with a reply address, and the unsubscribe header works when a mail app posts to it", async () => {
    const { sendMarketingEmail } = await import("@/lib/email/marketing-email")
    expect(await sendMarketingEmail({ to: "Sam@Example.org", subject: "Hi", bodyText: "Hello." })).toEqual({ ok: true, id: "email_1" })
    const sent = mocks.send.mock.calls[0]![0]
    expect(sent).toMatchObject({ to: "Sam@Example.org", replyTo: "support@allfantasy.ai", subject: "Hi" })
    expect(sent.text).toContain("Hello.")
    expect(sent.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click")

    const link = /^<(.+)>$/.exec(sent.headers["List-Unsubscribe"])![1]!
    const { POST } = await import("@/app/api/email/unsubscribe/route")
    const res = await POST(new Request(link, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    }))
    expect(res.status).toBe(200)
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { email: "sam@example.org" } }))
  })

  it("refuses a one-click post with a made-up token", async () => {
    const { POST } = await import("@/app/api/email/unsubscribe/route")
    const res = await POST(new Request("https://www.allfantasy.ai/api/email/unsubscribe?token=nope.nope", { method: "POST" }))
    expect(res.status).toBe(400)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
})

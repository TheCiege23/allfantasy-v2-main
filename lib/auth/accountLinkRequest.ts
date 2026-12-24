import {
  clearedLinkTicketCookie,
  isLinkableProvider,
  isLinkResultUrl,
  linkResultUrl,
  linkTicketFromCookieHeader,
  readLinkTicket,
  spentLinkTicketCookie,
} from "@/lib/auth/accountLinkTicket"

type AuthHandler = (req: Request, ctx: unknown) => Promise<Response>

/** The field Settings adds to NextAuth's own sign-in request: "start this one as a link". */
export const LINK_TICKET_FIELD = "linkTicket"

/** `/api/auth/callback/google` → ["callback", "google"] */
function actionOf(req: Request): { action: string; provider: string } {
  const [action = "", provider = ""] = (new URL(req.url).pathname.split("/api/auth/")[1] ?? "").split("/")
  return { action, provider }
}

async function requestedTicketId(req: Request): Promise<string | null> {
  try {
    return new URLSearchParams(await req.clone().text()).get(LINK_TICKET_FIELD)
  } catch {
    return null
  }
}

/** Did NextAuth send the browser to a provider? Then its own cookies now belong to that trip. */
function startedTrip(res: Response): boolean {
  return res.headers.getSetCookie().some((c) => /next-auth\.pkce\.code_verifier=[^;]/.test(c))
}

/** The handler's response, with the ticket cookie replaced and optionally sent somewhere else. */
function respond(res: Response, ticketCookie: string, location?: string): Response {
  const out = new Response(res.body, res)
  if (location) {
    // Whatever happened on the way, finishing a link does not change who is signed in.
    const kept = res.headers.getSetCookie().filter((c) => !c.split("=")[0]!.includes("next-auth.session-token"))
    out.headers.delete("set-cookie")
    for (const c of kept) out.headers.append("set-cookie", c)
    out.headers.set("location", location)
  }
  out.headers.append("set-cookie", ticketCookie)
  return out
}

/**
 * Keeps a link ticket tied to the ONE trip it was made for (lib/auth/accountLinkTicket).
 *
 *  - Settings starts the trip naming its ticket. If the cookie does not match, nothing is started: going on
 *    without it would be an ordinary sign-in.
 *  - An ordinary Google or Apple sign-in removes it. Otherwise someone who pressed Connect, gave up on
 *    Google's page and handed over the computer would have the NEXT person's Google linked to their account.
 *    That sign-in also replaces NextAuth's own cookies, so the abandoned trip can no longer finish. One that
 *    NextAuth refused started nothing, and removes nothing.
 *  - Every other end (signed out, signed in another way, used) leaves it SPENT rather than gone: the trip may
 *    still be open in another tab, and coming back to no ticket at all would make it an ordinary sign-in.
 *  - A trip that comes back unfinished (cancelled, timed out) returns to Settings, still signed in, instead
 *    of the login page's "social sign-in couldn't complete".
 */
export function withAccountLink(handler: AuthHandler): AuthHandler {
  return async (req, ctx) => {
    const { action, provider } = actionOf(req)
    const value = linkTicketFromCookieHeader(req.headers.get("cookie"))

    if (req.method === "POST" && action === "signin" && isLinkableProvider(provider)) {
      const asked = await requestedTicketId(req)
      if (asked !== null) {
        const ticket = await readLinkTicket(value, provider)
        if (ticket?.id === asked) return handler(req, ctx)
        // The shape next-auth's signIn() follows.
        return respond(Response.json({ url: linkResultUrl(provider, "expired") }), spentLinkTicketCookie())
      }
      const res = await handler(req, ctx)
      return value && startedTrip(res) ? respond(res, clearedLinkTicketCookie()) : res
    }

    if (!value) return handler(req, ctx)

    if (action === "callback" && isLinkableProvider(provider)) {
      const res = await handler(req, ctx)
      const finished = isLinkResultUrl(res.headers.get("location"))
      if (finished) return respond(res, spentLinkTicketCookie())
      const back = new Response(null, { status: 302, headers: res.headers })
      return respond(back, spentLinkTicketCookie(), linkResultUrl(provider, "failed"))
    }

    const res = await handler(req, ctx)
    const changesWho = req.method === "POST" && ["signin", "callback", "signout"].includes(action)
    return changesWho ? respond(res, spentLinkTicketCookie()) : res
  }
}

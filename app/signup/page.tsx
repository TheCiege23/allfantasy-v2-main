import { cookies, headers } from "next/headers";
import { AuthPageShell } from "@/components/auth/AuthPageShell";
import { AuthV4 } from "@/components/core-app/screens/AuthV4";
import { LaunchOfferStrip } from "@/components/launch/LaunchOfferStrip";
import { campaignQuery } from "@/lib/analytics/attribution";
import { readAttributionState } from "@/lib/analytics/attributionCookies";
import { buildLaunchOfferView, foundingOfferBeforeLaunch } from "@/lib/monetization/foundingMember";
import { inAppBrowserPlatform } from "@/lib/platform/inAppBrowser";



export const dynamic = "force-dynamic";

/*
 * ⚠ CUTOVER: AuthV4 replaced the previous SignupContent here.
 *
 * The auth WORKFLOW is unchanged and was NOT rewired — AuthV4 calls the same
 * next-auth `signIn('credentials')` and the same POST /api/auth/register that
 * SignupContent already used, and resolves provider availability through the same
 * isSocialProviderEnabled. It is a new presentation of the existing flow, verified
 * end to end in a browser: duplicate email surfaces the server's own error, a new
 * account is created and auto-signed-in, a wrong password returns the shared
 * message, and a correct one lands on /dashboard.
 *
 * AuthPageShell carries the page chrome.
 *
 * ⚡ THE FORM IS SERVER-RENDERED (2026-12-11). It sat inside ClientOnlyAuthPage, so the whole
 * server response was a "Loading…" shell and the form appeared only after every script had
 * downloaded and run: a 6.2 s LCP on a phone (PageSpeed, mobile). That boundary was added for a
 * hydration crash whose cause — chrome gated on an `x-af-pathname` header Railway strips — is fixed
 * in SafeGlobalChrome (usePathname). The one real server/browser difference left inside the form,
 * provider buttons decided from server-only credentials, now uses the public flags on both sides
 * (AuthV4 `providerShown`). __tests__/auth/auth-form-hydrates-cleanly.test.tsx renders the form on
 * the server and hydrates it, and fails on any mismatch. One-line rollback: restore the
 * SignupContent import and element.
 *
 * ⚠ THIS COMMENT LIVES ABOVE THE COMPONENT, NOT INSIDE THE JSX, AND MUST STAY
 * THERE. It previously sat between the AuthPageShell and AuthV4 elements as a
 * bare block comment. In JSX children position that is not a comment at all —
 * it is literal text, so the whole block rendered as visible copy at the top of
 * the production sign-up page. Commenting inside JSX requires wrapping the
 * block in braces; keeping it out here avoids the question entirely.
 */
export default async function SignupPage() {
  /*
   * Opened inside YouTube, Reddit or another app, Google refuses to sign anyone in, so the form leads with
   * email there. Decided here rather than in the browser so the first paint is already the right one.
   */
  const inApp = inAppBrowserPlatform((await headers()).get("user-agent"));
  const jar = await cookies();
  const { firstTouch, latestTouch } = readAttributionState((name) => jar.get(name)?.value);
  /*
   * The launch bar across the top: "Everything's free until Oct 15" with the countdown, and —
   * while founding pricing is switched on — that signing up now locks it in. The page is for people
   * without an account, so no session read: before launch, anyone who signs up here IS a founding
   * member. After launch the bar has no countdown and no founding line, so it renders nothing.
   */
  const prelaunchOffer = buildLaunchOfferView({ founding: null });
  const launchOffer = prelaunchOffer.prelaunch
    ? { ...prelaunchOffer, founding: foundingOfferBeforeLaunch({ signedIn: false }) }
    : null;
  return (
    <AuthPageShell>
      {launchOffer ? (
        <div className="af-core af-launch-signup-wrap">
          <LaunchOfferStrip offer={launchOffer} surface="signup" />
        </div>
      ) : null}
      {/* No sale strip here (2027-01-02): creating an account is free, and the page has that one job. */}
      <AuthV4 mode="signup" inApp={inApp} campaign={inApp ? campaignQuery(latestTouch ?? firstTouch) : ""} />
    </AuthPageShell>
  );
}

import { AuthPageShell } from "@/components/auth/AuthPageShell";
import { AuthV4 } from "@/components/core-app/screens/AuthV4";



export const dynamic = "force-dynamic";

/*
 * ⚠ CUTOVER: AuthV4 replaced the previous LoginContent here.
 *
 * The auth WORKFLOW is unchanged and was NOT rewired — AuthV4 calls the same
 * next-auth `signIn('credentials')` and the same POST /api/auth/register that
 * LoginContent already used, and resolves provider availability through the same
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
 * LoginContent import and element.
 *
 * ⚠ THIS COMMENT LIVES ABOVE THE COMPONENT, NOT INSIDE THE JSX, AND MUST STAY
 * THERE. It previously sat between the AuthPageShell and AuthV4 elements as a
 * bare block comment. In JSX children position that is not a comment at all —
 * it is literal text, so the whole block rendered as visible copy at the top of
 * the production sign-in page, above the "Welcome back" card. Commenting inside
 * JSX requires wrapping the block in braces; keeping it out here avoids the
 * question entirely.
 */
export default function LoginPage() {
  return (
    <AuthPageShell>
      <AuthV4 mode="signin" />
    </AuthPageShell>
  );
}

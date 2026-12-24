export type SignInProviderId = "google" | "spotify" | "apple" | "facebook" | "instagram" | "x" | "tiktok"

export interface ProviderStatus {
  id: SignInProviderId
  name: string
  configured: boolean
  linked: boolean
  disconnectable?: boolean
  disconnectBlockedReason?: "LOCKOUT_RISK" | null
}

export interface ConnectedAccountsResponse {
  providers: ProviderStatus[]
  /**
   * false when the list could not be read. `providers` is empty then, and an empty list from a
   * failed request must not be shown as "you have no sign-in methods".
   */
  ok?: boolean
}

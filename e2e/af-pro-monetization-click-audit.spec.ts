import { expect, test, type Page } from '@playwright/test'
import { isTokenPurchasableRule } from '../lib/tokens/tokenPurchasable'

function featureFromRequestUrl(url: string): string {
  const parsed = new URL(url)
  return String(parsed.searchParams.get('feature') ?? '')
}

async function mockAfProMonetization(page: Page) {
  await page.route('**/api/monetization/context**', async (route) => {
    const reqUrl = route.request().url()
    const parsed = new URL(reqUrl)
    const featureId = featureFromRequestUrl(reqUrl) || 'ai_chat'
    const ruleCodes = parsed.searchParams.getAll('ruleCode')
    const primaryRuleCode = ruleCodes[0] ?? 'ai_chimmy_chat_message'
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        entitlement: {
          plans: [],
          status: 'none',
          currentPeriodEnd: null,
          gracePeriodEnd: null,
        },
        entitlementMessage: 'Upgrade to AF Pro to unlock player-specific AI.',
        feature: {
          featureId,
          hasAccess: false,
          requiredPlan: 'AF Pro',
          upgradePath: `/upgrade?plan=pro&feature=${encodeURIComponent(featureId)}`,
          message: 'AF Pro is required for this AI workflow.',
        },
        tokenBalance: {
          balance: 0,
          lifetimePurchased: 0,
          lifetimeSpent: 0,
          lifetimeRefunded: 0,
          updatedAt: new Date().toISOString(),
        },
        tokenPreviews: [
          {
            ruleCode: primaryRuleCode,
            preview: {
              ruleCode: primaryRuleCode,
              featureLabel: 'AF Pro AI action',
              tokenCost: 2,
              currentBalance: 0,
              canSpend: false,
              requiresConfirmation: true,
            },
            error: null,
          },
        ],
      }),
    })
  })
}

test.describe('@monetization af pro monetization click audit', () => {
  test('af pro spotlight and in-context upgrade/token routes are wired', async ({ page }) => {
    await mockAfProMonetization(page)
    await page.goto('/e2e/af-pro-monetization', { waitUntil: 'domcontentloaded' })

    await expect(page.getByRole('heading', { name: /e2e af pro monetization harness/i })).toBeVisible()

    await expect(page.getByTestId('af-pro-spotlight')).toBeVisible()
    await expect(page.getByTestId('af-pro-upgrade-link')).toHaveAttribute('href', /\/upgrade\?plan=pro/)
    await expect(page.getByTestId('af-pro-token-link')).toHaveAttribute('href', /\/tokens/)

    await expect(page.getByTestId('af-plan-diff-af-pro')).toBeVisible()
    await expect(page.getByTestId('af-plan-diff-af-commissioner')).toBeVisible()
    await expect(page.getByTestId('af-plan-diff-af-supreme')).toBeVisible()

    /*
     * "Buy tokens" is offered only for an action a screen can actually charge tokens for: the
     * allowlist in lib/tokens/tokenPurchasable.ts (census of 2026-09-25, "the price table is not a
     * menu"). InContextMonetizationCard filters its rule codes through isTokenPurchasableRule, so a
     * card whose rule is not on the list shows the upgrade alone. This loop used to expect a token
     * link on every card and failed on the first one without it.
     *
     * The upgrade link is asserted first on purpose: it and the token link come from the same
     * monetization-context answer, so once it is there the absence of a token link is a fact about
     * the card, not about a card that has not loaded yet.
     */
    const cards: Array<[prefix: string, ruleCode: string]> = [
      ['afpro-trade', 'ai_trade_analyzer_full_review'],
      ['afpro-matchup', 'ai_matchup_explanation_single'],
      ['afpro-planning', 'ai_weekly_planning_session'],
      ['afpro-player-ai', 'ai_lineup_recommendation_explanation_single'],
    ]
    for (const [prefix, ruleCode] of cards) {
      await expect(page.getByTestId(`${prefix}-upgrade-cta`)).toHaveAttribute(
        'href',
        /\/upgrade\?plan=pro&feature=/
      )
      const buyTokens = page.getByTestId(`${prefix}-buy-tokens-cta`)
      if (isTokenPurchasableRule(ruleCode)) {
        await expect(buyTokens).toHaveAttribute('href', /\/tokens\?ruleCode=/)
      } else {
        await expect(buyTokens).toHaveCount(0)
      }
    }
  })
})


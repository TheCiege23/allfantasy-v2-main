/**
 * What a marketing email looks like. Pure, so tests and previews can render one without sending it.
 *
 * The body is plain text. A paragraph that is only `[Label](https://…)` becomes a button. Every email
 * ends with who sent it, their postal address and an unsubscribe link, which US law (CAN-SPAM) asks for.
 */

export const MARKETING_POSTAL_ADDRESS = "Brown Pig LLC, 1621 Central Ave, Cheyenne, WY 82001"
/** Where a reply lands. */
export const MARKETING_REPLY_TO = "support@allfantasy.ai"

const BUTTON_LINE = /^\[([^\]\n]{1,60})\]\((https:\/\/[^\s)]+)\)$/

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function paragraphs(bodyText: string): string[] {
  return bodyText
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
}

function paragraphHtml(paragraph: string): string {
  const button = BUTTON_LINE.exec(paragraph)
  if (!button) return `<p style="margin:0 0 16px;">${escapeHtml(paragraph).replace(/\n/g, "<br />")}</p>`
  return `<p style="margin:24px 0;"><a href="${escapeHtml(button[2]!)}" style="display:inline-block;background:#6d28d9;color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;line-height:20px;padding:14px 24px;border-radius:10px;">${escapeHtml(button[1]!)}</a></p>`
}

export function renderMarketingEmail(params: { bodyText: string; unsubscribeUrl: string }): { html: string; text: string } {
  const parts = paragraphs(params.bodyText)
  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#ffffff;">
  <main style="max-width:560px;margin:0 auto;padding:24px 20px;font-family:Arial,sans-serif;font-size:16px;line-height:1.55;color:#0f172a;">
    ${parts.map(paragraphHtml).join("\n    ")}
    <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;" />
    <p style="margin:0;font-size:12px;color:#64748b;">
      You are getting this because you signed up for AllFantasy.
      <a href="${escapeHtml(params.unsubscribeUrl)}" style="color:#475569;">Unsubscribe</a>.<br />
      ${escapeHtml(MARKETING_POSTAL_ADDRESS)}
    </p>
  </main>
</body>
</html>`
  const text = [
    ...parts.map((paragraph) => {
      const button = BUTTON_LINE.exec(paragraph)
      return button ? `${button[1]}: ${button[2]}` : paragraph
    }),
    `--\nYou are getting this because you signed up for AllFantasy.\nUnsubscribe: ${params.unsubscribeUrl}\n${MARKETING_POSTAL_ADDRESS}`,
  ].join("\n\n")
  return { html, text }
}

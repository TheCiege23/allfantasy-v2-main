const MIN_HUMAN_FILL_TIME_MS = 1200

/** A hidden field a person never fills in, or a form sent faster than a person can type. */
export function filledByRobot(body: Record<string, unknown>): boolean {
  if (typeof body.website === 'string' && body.website.trim()) return true
  const renderedAt = body.form_rendered_at
  if (typeof renderedAt !== 'number' || !Number.isFinite(renderedAt)) return false
  const elapsed = Date.now() - renderedAt
  return elapsed >= 0 && elapsed < MIN_HUMAN_FILL_TIME_MS
}

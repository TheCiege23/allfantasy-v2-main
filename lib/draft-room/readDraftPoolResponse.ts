/** Retry only interrupted or transient reads, never selections or access failures. */
export async function readDraftPoolResponse(read: () => Promise<Response>, current: () => boolean) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await read()
      if (!res.ok) {
        if (attempt || ![408, 502, 503, 504].includes(res.status) || !current()) return null
        await res.body?.cancel().catch(() => {})
      } else {
        const data = await res.json()
        return current() ? { res, data } : null
      }
    } catch (error) {
      if (attempt || !current()) throw error
    }
    await new Promise(resolve => setTimeout(resolve, 350 + Math.random() * 400))
    if (!current()) return null
  }
}

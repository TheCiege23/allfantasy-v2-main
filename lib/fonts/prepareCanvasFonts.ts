/** Canvas snapshots a face at draw time. Wait for local fonts before painting, with a
 * bounded fallback for offline or restricted webviews. HTML previews reflow on their own. */
export async function prepareCanvasFonts() {
  if (typeof document === 'undefined' || !document.fonts?.load) return
  const faces = [
    '400 36px Anton', '400 32px "Sedgwick Ave Display"', '400 32px "Permanent Marker"',
    '700 24px "JetBrains Mono"', ...[400, 600, 700, 800, 900].map(w => w + ' 24px Archivo'),
  ]
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      Promise.all(faces.map(font => document.fonts.load(font, 'AllFantasy 123 Á'))),
      new Promise(resolve => { timer = setTimeout(resolve, 1500) }),
    ])
  } catch {
    // The canvas font stacks include safe system fallbacks.
  } finally {
    clearTimeout(timer)
  }
}

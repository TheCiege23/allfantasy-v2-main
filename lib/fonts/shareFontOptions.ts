import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// WOFF works both in the browser and in next/og. Keep Archivo first for unspecified copy.
// Only load the weights used by image templates, once per process, after access checks.
const faces = [
  ['Archivo', 'archivo', 400],
  ['Archivo', 'archivo', 600],
  ['Archivo', 'archivo', 700],
  ['Archivo', 'archivo', 800],
  ['Archivo', 'archivo', 900],
  ['Anton', 'anton', 400],
  ['Sedgwick Ave Display', 'sedgwick-ave-display', 400],
  ['Permanent Marker', 'permanent-marker', 400],
  ['JetBrains Mono', 'jetbrains-mono', 700],
] as const

async function readFaces() {
  return Promise.all(faces.map(async ([name, slug, weight]) => ({
    name, weight, style: 'normal' as const,
    data: await readFile(join(process.cwd(), 'public', 'fonts', 'landing', `${slug}-latin-${weight}-normal.woff`)),
  })))
}

let pending: Promise<Awaited<ReturnType<typeof readFaces>> | null> | undefined

/** Do not fail the entire image if a deployment is missing its font assets. */
export async function shareFontOptions() {
  pending ??= readFaces().catch(() => {
    pending = undefined
    console.warn('[share] Landing fonts unavailable. Using the image renderer fallback.')
    return null
  })
  const fonts = await pending
  return fonts ? { fonts } : {}
}

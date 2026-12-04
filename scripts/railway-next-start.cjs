/**
 * railway-next-start.cjs
 *
 * Starts Next on Railway. That is all it does.
 *
 * It used to run Next on PORT+1 behind an HTTP proxy that buffered every HTML
 * response and, when the document arrived without a shell, wrapped it in a
 * hand-built <!DOCTYPE html><html><head>…<body> before sending it on.
 *
 * That could not work, and it is why every page rendered for an instant and
 * then went blank. React hydrates against the document it rendered; a <html>
 * and <body> it never produced are a mismatch at the root, so hydration failed
 * with #418, escalated to #423, and the client re-render tore the document
 * down — "Failed to execute 'appendChild' on 'Node': Only one element on
 * document allowed", then an AggregateError, then an empty page. A missing
 * shell renders unstyled; a fabricated one renders nothing.
 *
 * It also hid the problem it was papering over: the fabricated
 * <body class="antialiased min-h-screen mode-readable"> in the served HTML was
 * this file's string literal, not the root layout's, so the output looked far
 * healthier than the build actually was.
 *
 * If HTML arrives without a document shell, fix the render. Do not re-add a
 * rewriter here.
 */
'use strict'

const { spawn } = require('node:child_process')
const path = require('node:path')

const port = process.env.PORT || '8080'
const hostname = process.env.HOST || '0.0.0.0'
const nextBin = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next')

// Keep the JS heap well under the container's memory cap (8 GB since 2026-12-03, a cost
// decision). Without a ceiling V8 sizes its heap from the host, grows past the cap during a
// spike, and the container is SIGKILLed with no stack trace: users see a 502 and a ~2 min
// restart. With one, V8 collects garbage hard as it nears the ceiling, and a true leak fails
// as a logged "heap out of memory" instead of a silent kill. 5 GB leaves ~3 GB for buffers,
// native memory and the image cache. A flag on argv wins over any value in NODE_OPTIONS.
// Override with NEXT_MAX_HEAP_MB if the container cap changes.
const heapMb = Number.parseInt(process.env.NEXT_MAX_HEAP_MB || '', 10) || 5120

console.log(`[railway-next-start] starting next on ${hostname}:${port} (heap ceiling ${heapMb} MB)`)

// Cap glibc's malloc arenas. By default glibc makes up to 8 arenas per core, and memory freed by
// native code (the Prisma query engine, sharp) stays in them instead of going back to the OS. On
// 2026-12-04 one /admin load left this process at 6,491 MB RSS with 226 MB of JS heap, and a few
// ordinary requests later it was SIGKILLed at the 8 GB cap. 2 arenas is the usual setting for
// this. It is read once when the process starts, so it has to be in the child's environment.
// A value already set on the service wins.
const childEnv = { ...process.env, MALLOC_ARENA_MAX: process.env.MALLOC_ARENA_MAX || '2' }

const child = spawn(process.execPath, [`--max-old-space-size=${heapMb}`, nextBin, 'start', '-p', String(port), '-H', hostname], {
  cwd: process.cwd(),
  env: childEnv,
  stdio: 'inherit',
})

let shuttingDown = false

function forward(signal) {
  if (shuttingDown) return
  shuttingDown = true
  if (!child.killed) child.kill(signal)
}

process.on('SIGTERM', () => forward('SIGTERM'))
process.on('SIGINT', () => forward('SIGINT'))

child.on('exit', (code, signal) => {
  console.error(
    `[railway-next-start] next exited code=${code ?? 'null'} signal=${signal ?? 'null'}`,
  )
  process.exit(code ?? 1)
})

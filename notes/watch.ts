// A live page of the cells in notes/:
//     bun notes/watch.ts [FILE]
// FILE is a SQLite database, which is only read. Without it the cells run on sample rows. PORT (4747) is where the page is.
// Saving a .blood file builds the program again. Moving a slider only runs it, with `--set`, and so does a change in FILE.
// The page can also edit cells.blood. It is the same file, so another editor can be used at the same time.
// While something does not compile, the page keeps the last rows, and the sliders still work. Stop it with Ctrl-C.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, watch, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = join(import.meta.dir, '..')
const file = process.argv[2] ? resolve(process.argv[2]) : undefined
if (file && !existsSync(file)) {
  console.error(`there is no file ${file}`)
  process.exit(2)
}
mkdirSync(join(root, 'build'), { recursive: true })
const program = join(root, 'build', `notes-${process.pid}`)
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'FORCE_COLOR'))

/** What a page that opens now must know. */
const last: { code?: object; build?: object; run?: object } = {}
function tell(kind: 'code' | 'build' | 'run', message: object) {
  last[kind] = { kind, ...message }
  server.publish('page', JSON.stringify(last[kind]))
}

/** Does `work` again when it is asked for while it runs, but only once for many times. */
function latest(work: () => Promise<void>) {
  let running = false, again = false
  return async () => {
    if (running) { again = true; return }
    running = true
    try {
      do { again = false; await work() } while (again)
    } finally { running = false }
  }
}

async function output(command: string[], started?: (p: Bun.Subprocess) => void) {
  const p = Bun.spawn(command, { cwd: root, env: environment, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  started?.(p)
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code, signal: p.signalCode }
}

// The code

const cells = join(import.meta.dir, 'cells.blood')
let code: string | undefined
/** Tells the pages when the file is not what they know. */
function readCode() {
  const now = existsSync(cells) ? readFileSync(cells, 'utf8') : ''
  if (now === code) return
  code = now
  tell('code', { text: now })
}
/** Writes what a page has, unless the file is no longer the one that it started from. */
function save(text: string, from: string): boolean {
  readCode()
  if (code !== from) return false
  writeFileSync(cells, text)
  readCode()
  return true
}

// Running

const values = new Map<string, string>()
let current: { process: Bun.Subprocess; since: number } | undefined

/** What a change in the file looks like. An empty -wal is the same as none. */
function state() {
  if (!file) return ''
  return [file, `${file}-wal`].map((f) => {
    const s = statSync(f, { throwIfNoEntry: false })
    return s?.size ? `${s.mtimeMs}/${s.size}` : ''
  }).join()
}
let seen = ''

const runOnce = latest(async () => {
  if (!existsSync(program)) return
  seen = state()
  const start = performance.now()
  const sets = [...values].flatMap(([name, value]) => ['--set', `${name}=${value}`])
  const { out, err, code, signal } = await output([program, ...(file ? [file] : []), '--json', ...sets], (p) => { current = { process: p, since: start } })
  current = undefined
  if (signal === 'SIGTERM') return
  // The lines go on as text: numbers can be too large for JavaScript.
  tell('run', { lines: out.split('\n').filter(Boolean), error: err.trim() || (code && !out ? `the program stopped with ${signal ?? code}` : ''), ms: performance.now() - start })
})
function run() {
  // A slow query must not hold up what is asked now.
  if (current && performance.now() - current.since > 500) current.process.kill()
  void runOnce()
}

// Building

const build = latest(async () => {
  tell('build', { state: 'building' })
  const start = performance.now()
  const next = `${program}-next`
  const { out, err, code } = await output(['blood', 'build', '--dev', '--no-color', 'notes.main', '-o', next])
  const seconds = (performance.now() - start) / 1000
  if (code !== 0) return tell('build', { state: 'failed', seconds, error: (out + err).trim() })
  renameSync(next, program)
  tell('build', { state: 'built', seconds })
  run()
})

// The page

const port = Number(process.env.PORT ?? 4747)
const hosts = [`127.0.0.1:${port}`, `localhost:${port}`]
const server = Bun.serve({
  hostname: '127.0.0.1', port,
  fetch(request, server) {
    // Other web sites that are open in the browser must not read the data.
    const origin = request.headers.get('origin')
    if (!hosts.includes(request.headers.get('host') ?? '') || (origin && !hosts.some((h) => origin === `http://${h}`))) return new Response('no', { status: 403 })
    const path = new URL(request.url).pathname
    if (path === '/live') return server.upgrade(request) ? undefined : new Response('a WebSocket is wanted here', { status: 400 })
    if (path === '/') return new Response(Bun.file(join(import.meta.dir, 'page.html')))
    if (path === '/editor.js') return new Response(Bun.file(join(import.meta.dir, 'editor.js')))
    return new Response('not found', { status: 404 })
  },
  websocket: {
    open(socket) {
      socket.subscribe('page')
      socket.send(JSON.stringify({ kind: 'hello', file: file ?? 'sample rows' }))
      for (const message of [last.code, last.build, last.run]) if (message) socket.send(JSON.stringify(message))
    },
    message(socket, text) {
      const message = JSON.parse(String(text)) as { name: string; value: string | null } | { save: string; from: string }
      if ('save' in message) {
        if (!save(message.save, message.from)) socket.send(JSON.stringify(last.code))
        return
      }
      const { name, value } = message
      if (value === null) values.delete(name)
      else values.set(name, value)
      run()
    },
  },
})

// Editors write a file in several steps, so wait until they are done.
let timer: Timer | undefined
watch(import.meta.dir, (_, name) => {
  if (!name?.endsWith('.blood')) return
  clearTimeout(timer)
  timer = setTimeout(() => { readCode(); void build() }, 30)
})
if (file) setInterval(() => { if (!current && state() !== seen) run() }, 250)

function stop() {
  current?.process.kill()
  for (const f of [program, `${program}-next`]) if (existsSync(f)) Bun.spawnSync(['rm', f])
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
console.log(`http://localhost:${port}  shows ${file ?? 'sample rows'}. Edit the code there, or notes/cells.blood in your own editor.`)
readCode()
void build()

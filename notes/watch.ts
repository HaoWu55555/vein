#!/usr/bin/env bun
// vein-notes [DATABASE]: a live page of questions asked of an app's database. Run it in the folder of any app that uses vein:
// its tables are there to use, and nothing has to be set up. DATABASE is a SQLite file or a postgres:// address; without
// it, DATABASE_URL counts, also from the app's .env. With a DATABASE and no app, the tables are read from the database.
// The database is only read. The cells are kept in .notes/cells.blood. PORT (4747) is where the page is.
//     ln -s "$PWD/notes/watch.ts" ~/.local/bin/vein-notes      once, to have the command everywhere
// Saving a .blood file builds the program again. As that takes seconds, Blood's VM runs the cells first: it tells what they ask,
// and the program that is there already answers that. Moving a slider only runs the program, with `--set`, and so does a
// change in a SQLite file. The page can also edit the cells. It is the same file, so another editor can be used at the same time.
// While something does not compile, the page keeps the last rows, and the sliders still work. Stop it with Ctrl-C.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, watch, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { notebook } from './workspace.ts'

function stopWith(why: string): never {
  console.error(why)
  process.exit(2)
}
const given = process.argv[2] ?? process.env.DATABASE_URL
const isPostgres = /^postgres(ql)?:\/\//.test(given ?? '')
/** The SQLite file, if it is one. */
const file = given && !isPostgres ? resolve(given.replace(/^(sqlite|file):(\/\/)?/, '')) : undefined
if (file && !existsSync(file)) stopWith(`there is no file ${file}`)
const database = file ?? given
console.error('getting ready ... (the first time takes a while)')
const notes = await notebook(process.cwd(), database).catch((e) => stopWith(e.message))
if (!database && notes.about !== 'sample rows') stopWith(`which database? DATABASE_URL is not set.\n  vein-notes shop.db\n  vein-notes postgres://user:password@localhost:5432/shop`)
/** Without the password. */
const shownDatabase = file ?? (given ? `${new URL(given).host}${new URL(given).pathname}` : '')
const title = [notes.about, shownDatabase].filter(Boolean).join(' on ')

const { root, cells } = notes
mkdirSync(join(root, 'build'), { recursive: true })
const program = join(root, 'build', `notes-${process.pid}`)
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'FORCE_COLOR'))
if (database) environment.NOTES_DATABASE = database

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

async function output(command: string[], started?: (p: Bun.Subprocess) => void, input?: string) {
  const p = Bun.spawn(command, { cwd: root, env: environment, stdin: input === undefined ? 'ignore' : Buffer.from(input), stdout: 'pipe', stderr: 'pipe' })
  started?.(p)
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code, signal: p.signalCode }
}

// The code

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
const valuesNow = () => JSON.stringify([...values])
/** What the cells came to in the VM: at which save and with which values, and whether the program has answered it. */
let plan: { save: number; values: string; knobs: string[]; questions: string; wrong: string; seconds: number; answered: boolean } | undefined
/** How many times something was saved, and at which of them the program was built. */
let saves = 0, built = 0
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
  // With other values the VM's questions no longer hold, and an older program does not know the cells: the next build runs them.
  const its = plan && (plan.save > built || plan.values === valuesNow()) ? plan : undefined
  if (its && its.values !== valuesNow()) return
  seen = state()
  const start = performance.now()
  const sets = [...values].flatMap(([name, value]) => ['--set', `${name}=${value}`])
  const { out, err, code, signal } = its && !its.questions ? { out: '', err: '', code: 0, signal: null }
    : await output([program, '--json', ...(its ? ['--asked'] : sets)], (p) => { current = { process: p, since: start } }, its?.questions)
  current = undefined
  if (signal === 'SIGTERM') return
  // The lines go on as text: numbers can be too large for JavaScript.
  const lines = [...its?.knobs ?? [], ...out.split('\n').filter(Boolean)]
  if (its) its.answered = true
  tell('run', { lines, error: [its?.wrong, err.trim() || (code && !out ? `the program stopped with ${signal ?? code}` : '')].filter(Boolean).join('\n'), ms: performance.now() - start, early: its && its.save > built ? its.seconds : undefined })
})
function run() {
  // A slow query must not hold up what is asked now.
  if (current && performance.now() - current.since > 500) current.process.kill()
  void runOnce()
}

// Building

let early: Bun.Subprocess | undefined, builder: Bun.Subprocess | undefined
/** Lets the VM run the cells. When it cannot, as when a cell uses the database itself, the build is waited for. */
async function quickly(save: number, start: number) {
  const of = valuesNow()
  for (let parts = 1; save === saves && built < save && parts < 100;) {
    const { out, err } = await output(['blood', 'test', '--no-color', ...notes.quick(values, parts)], (p) => { early = p })
    early = undefined
    const got = [...(out + err).matchAll(/assertion_failed: <<(\d+) (\d+) (.*)>>$/gm)].sort((a, b) => +a[1]! - +b[1]!), size = Number(got[0]?.[2]), text = got.map((g) => g[3]).join('')
    if (!got.length || (got.length === parts && text.length < size && parts > size / 1000)) return
    if (text.length !== size) { parts = Math.ceil(size / (got[0]![3]!.length || 1)); if (got.length >= parts) return; continue }
    if (save !== saves || built >= save) return
    const lines = decodeURIComponent(text).split('\n').filter(Boolean), are = lines.map((l) => JSON.parse(l) as object)
    plan = {
      save, values: of, seconds: (performance.now() - start) / 1000, answered: false,
      knobs: lines.filter((_, i) => 'knob' in are[i]! || 'choice' in are[i]!), questions: lines.filter((_, i) => 'title' in are[i]!).join('\n'),
      wrong: are.flatMap((x) => 'wrong' in x ? [x.wrong] : []).join('\n'),
    }
    return run()
  }
}

const buildOnce = latest(async () => {
  const save = saves, start = performance.now()
  tell('build', { state: 'building' })
  const next = `${program}-next`
  try { await notes.update() } catch (e) { return tell('build', { state: 'failed', seconds: 0, error: (e as Error).message }) }
  const rows = quickly(save, start)
  const { out, err, code } = await output(['blood', 'build', '--dev', '--no-color', notes.program, '-o', next], (p) => { builder = p })
  builder = undefined
  const seconds = (performance.now() - start) / 1000
  // What is saved now is built next.
  if (save !== saves) { await rows; return }
  if (code !== 0) return tell('build', { state: 'failed', seconds, error: (out + err).trim() })
  renameSync(next, program)
  built = save
  // In a large notebook the build can be first.
  early?.kill()
  tell('build', { state: 'built', seconds })
  // The rows are there already if the VM was first.
  if (plan?.save !== save || plan.values !== valuesNow() || !(plan.answered || current)) { plan = undefined; run() }
})
function build() {
  saves++
  builder?.kill()
  early?.kill()
  void buildOnce()
}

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
      socket.send(JSON.stringify({ kind: 'hello', file: title, cells }))
      for (const message of [last.code, last.build, last.run]) if (message) socket.send(JSON.stringify(message))
    },
    message(socket, text) {
      const message = JSON.parse(String(text)) as { name: string; value: string | null } | { save: string; from: string } | { again: true }
      if ('again' in message) return run()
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
for (const folder of notes.watched) {
  watch(folder, { recursive: true }, (_, name) => {
    // Hidden folders are not of the app, but the one of the cells is watched by itself.
    if (!name?.endsWith('.blood') || /(^|\/)(\.|build\/|node_modules\/)/.test(name)) return
    clearTimeout(timer)
    timer = setTimeout(() => { readCode(); build() }, 30)
  })
}
if (file) setInterval(() => { if (!current && state() !== seen) run() }, 250)

function stop() {
  for (const p of [current?.process, builder, early]) p?.kill()
  for (const f of [program, `${program}-next`]) if (existsSync(f)) Bun.spawnSync(['rm', f])
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
console.log(`http://localhost:${port}  shows ${title}. The cells are in ${cells}.`)
readCode()
build()

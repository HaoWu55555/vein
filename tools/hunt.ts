// hunt.ts : looks for bugs with seeds that nobody has tried, for jr to run while a machine is idle:
//   jr idle add vein-hunt --on 5950x --cpus 4 --mem 6G --follow origin/main --timeout 20m -e POSTGRES=/path/to/postgres-17.5 -- bun tools/hunt.ts
//   bun tools/hunt.ts report             the bugs so far, in HUNT_DIR (~/vein-hunt)
//   bun tools/hunt.ts again TESTER SEED  runs one seed again and shows what is wrong
// It runs the random checks of live/ on SQLite and, with POSTGRES (see checks/live.sh), on servers of its own, and the laws of
// the values. JOBS (4) run side by side, and new ones start for MINUTES (8). What fails is saved at once and its seed is run
// again. If it fails again, it goes to the bug it belongs to: bugs/KEY has bug.txt, the smallest example, and seen.txt, a line
// for each time. `once` holds what did not fail again. The exit code is 1 only for a bug that is new, and 2 if the hunt itself
// could not run: that is no bug, and nothing is filed.
// The round is stopped with SIGTERM when the machine is wanted; what was not done by then is done in the next round.
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

process.chdir(join(import.meta.dir, '..'))
const { POSTGRES, HUNT_DIR = join(homedir(), 'vein-hunt'), JR_ROUND = '0', JOBS = '4', MINUTES = '8' } = process.env
const LONGEST = 3 * 60_000
const commit = Bun.spawnSync(['git', 'rev-parse', 'HEAD']).stdout.toString().trim()

type Tester = { postgres?: true; alone?: true; count: number; command: (seed: number, count: number, port: number) => (string | number)[] }
type Failure = { seed: number; title: string; text: string }

/** `count` seeds take about 10 seconds. */
const live = (part: string, count: number): Tester => ({ count, command: (seed, n) => ['./build/live', 'sqlite', n, seed, part] })
const liveOnPostgres = (part: string, count: number): Tester => ({ postgres: true, count, command: (seed, n, port) => ['./build/live', port, n, seed, part] })
const testers: Record<string, Tester> = {
  'changes-postgres': liveOnPostgres('changes', 2000), 'queries-postgres': liveOnPostgres('queries', 1000),
  'changes-sqlite': live('changes', 30000), 'queries-sqlite': live('queries', 8000),
  // One at a time: they share Blood's store.
  values: { alone: true, count: 100, command: (seed, n) => ['blood', 'test', '--frozen', '--release', '--seeds', `${seed}:${n}`, 'vein/laws_tests.blood', 'pg/laws_tests.blood'] },
}
const names = Object.keys(testers).filter((n) => POSTGRES || !testers[n]!.postgres)

const running = new Set<Bun.Subprocess>(), folders = new Set<string>()
let stopping = false
function start<Out extends 'pipe' | 'ignore'>(command: (string | number)[], stdout: Out) {
  const p = Bun.spawn(command.map(String), { stdin: 'ignore', stdout, stderr: 'pipe' })
  running.add(p); void p.exited.then(() => running.delete(p))
  return p
}
async function clean() {
  stopping = true
  const last = [...running]; for (const p of last) p.kill('SIGKILL')
  await Promise.all(last.map((p) => p.exited))
  for (const d of folders) rmSync(d, { recursive: true, force: true })
}
for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, async () => { console.log('stopped'); await clean(); process.exit(1) })

type Server = { port: number; p: Bun.Subprocess }
/** Starts a Postgres of our own on a new database. */
async function postgres(folder: string): Promise<Server> {
  const dir = mkdtempSync(join(tmpdir(), 'vein-hunt-')); folders.add(dir)
  cpSync(join(folder, 'ready'), join(dir, 'data'), { recursive: true })
  const free = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } }), port = free.port; free.stop(true)
  // A small log of changes, as the folder is in memory.
  const settings = ['listen_addresses=127.0.0.1', 'fsync=off', 'max_wal_size=64MB', 'min_wal_size=32MB'].flatMap((c) => ['-c', c])
  const p = start([join(folder, 'bin/postgres'), '-D', join(dir, 'data'), '-p', port, '-k', dir, ...settings], 'ignore'), said = new Response(p.stderr).text()
  for (const t = Date.now(); ; await Bun.sleep(100)) {
    if (p.exitCode !== null) throw new Error(`Postgres did not start: ${(await said).slice(-3000)}`)
    if (Date.now() - t > 20000) throw new Error('Postgres does not answer')
    try { (await Bun.connect({ hostname: '127.0.0.1', port, socket: { data() {} } })).end(); await Bun.sleep(300); return { port, p } } catch { /* not yet */ }
  }
}

/** Runs `count` seeds of a tester. Gives null if all is well, or else what it said. */
async function run(name: string, seed: number, count: number, port: number): Promise<string | null> {
  const p = start(testers[name]!.command(seed, count, port), 'pipe')
  let late = false; const timer = setTimeout(() => { late = true; p.kill('SIGKILL') }, LONGEST)
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); clearTimeout(timer)
  // `blood test` ends with 1 if a law is broken, and with 2 if it could not run any.
  if (name === 'values' && code === 2 && !stopping) { console.log(`The hunt cannot run: \`blood test\` refused\n${out}${err}`); await clean(); process.exit(2) }
  return code === 0 ? null : `${out}${err}\n${late ? `not done after ${LONGEST / 60000} minutes` : `ended with ${p.signalCode ?? code}`}\n`
}

/** Words that say what a statement is made of, and not what it does. */
const PLAIN = new Set(['SELECT', 'FROM', 'AS', 'WHERE', 'ON', 'ORDER', 'BY', 'ASC'])
/** The failures in what a tester said. Those with the same title are the same bug. */
function failures(name: string, said: string): Failure[] {
  if (name === 'values') return ofTests(said)
  const out: Failure[] = []
  for (const m of said.matchAll(/^seed (\d+), (\w+): (.*)\n([^]*?)\ndatabase: ([^]*?)\nlists: {4}[^]*?\nstart: {4}[^]*?\n\n/gm)) {
    const [text, seed, part, what, sql, got] = m as unknown as [string, string, string, string, string, string]
    const wrong = /^\[(Error\.\w+)/.exec(got)?.[1] ?? /^(Error\.\w+)/.exec(got)?.[1] ?? 'other rows'
    // A change says itself of what kind it is. Of a query, the words of the smallest example tell.
    const words = part === 'changes' ? '' : ` with ${[...new Set(sql.replace(/"[^"]*"/g, '').match(/\b[A-Z]{2,}\b/g) ?? [])].filter((w) => !PLAIN.has(w)).sort().join(' ')}`
    out.push({ seed: Number(seed), title: `${part}: ${part === 'changes' ? `${what}, ` : ''}${wrong}${words}`, text })
  }
  return out
}

/** The same for `blood test`, which gives the first seed of each test that fails, and for a property its smallest example. */
function ofTests(said: string): Failure[] {
  return [...said.matchAll(/^(\S.*?) \(depth .*\n\s+fail .*?seed=(\d+): ([^]*?)(?=^\S.*\(depth |^skipped |^listed=|$(?![^]))/gm)].map((m) => {
    const [, test, seed, text] = m as unknown as [string, string, string, string]
    const wrong = /violated (.*?) property /.exec(text)?.[1] ?? text.split('\n')[0]!.replace(/#\w+/g, '').replace(/:\d+$/, '')
    return { seed: Number(seed), title: `values: ${test}: ${wrong}`, text: `${test}\n${text.replace(/^ +#\d+ .*\n/gm, '')}` }
  })
}

const at = (...p: string[]) => join(HUNT_DIR, ...p)
const read = (f: string) => existsSync(f) ? readFileSync(f, 'utf8') : ''
const list = (kind: string) => existsSync(at(kind)) ? readdirSync(at(kind)) : []

/** Adds a sighting to its bug. Says whether the bug is new. */
function file(f: Failure, name: string): boolean {
  const key = new Bun.CryptoHasher('sha1').update(f.title).digest('hex').slice(0, 6), dir = at('bugs', key), old = read(join(dir, 'bug.txt'))
  const text = `${f.title}\nAgain: bun tools/hunt.ts again ${name} ${f.seed}\nCode: ${commit}\n\n${f.text}`
  mkdirSync(dir, { recursive: true }); if (!old || text.length < old.length) writeFileSync(join(dir, 'bug.txt'), text)
  appendFileSync(join(dir, 'seen.txt'), `${new Date().toISOString()} ${commit.slice(0, 10)} ${name} ${f.seed}\n`)
  if (!old) console.log(`NEW    ${key}: ${dir}\n${text.slice(0, 2500)}\n`)
  return !old
}

/** Runs one seed again. Gives what is wrong with it; empty if all is well. */
async function look(name: string, seed: number, port: number): Promise<Failure[]> {
  const said = await run(name, seed, 1, port); if (said === null) return []
  const all = failures(name, said); if (all.length) return all.map((f) => ({ ...f, seed }))
  // A program that ended early or too late, and could not say why.
  const line = said.split('\n').find((l) => l.trim()) ?? ''
  return [{ seed, title: `${name.split('-')[0]}: ${line.replace(/#\w+/g, '').replace(/\d+/g, 'N').slice(0, 150)}`, text: said.slice(0, 5000) }]
}

/** The seeds that failed. If the tester could not say, the first is searched for: the one that ends the shortest run that fails. */
async function guilty(name: string, seed: number, count: number, said: string, port: number): Promise<number[]> {
  const known = failures(name, said).map((f) => f.seed); if (known.length && !known.some(Number.isNaN)) return [...new Set(known)]
  let good = 0, bad = count
  while (bad - good > 1 && !stopping) { const mid = Math.floor((good + bad) / 2); if (await run(name, seed, mid, port) === null) good = mid; else bad = mid }
  return [seed + bad - 1]
}

function build() {
  if (POSTGRES && !existsSync(join(POSTGRES, 'ready'))) { console.log('POSTGRES has no folder `ready`: see checks/live.sh'); process.exit(2) }
  const blood = (...args: string[]) => { const r = Bun.spawnSync(['blood', ...args]); if (r.exitCode !== 0) { console.log(`blood ${args.join(' ')} failed\n${r.stdout}${r.stderr}`); process.exit(2) } }
  // `blood test --frozen` wants that all was read before. In every round, as Blood's cache and store can be gone while build/ is still there.
  blood('pkg', 'fetch'); blood('check')
  mkdirSync('build', { recursive: true }); const mark = 'build/hunted'
  const changed = Bun.spawnSync(['git', 'status', '--porcelain']).stdout.length > 0
  if (!changed && read(mark) === commit && existsSync('build/live')) return
  rmSync(mark, { force: true })
  blood('build', 'live.main', '--release', '-o', 'build/live')
  if (!changed) writeFileSync(mark, commit)
}

async function hunt() {
  for (const k of ['bugs', 'once', 'waiting']) mkdirSync(at(k), { recursive: true })
  build()
  const round = Number(JR_ROUND), until = Date.now() + Number(MINUTES) * 60_000, busy = new Set<string>()
  const fine = new Map(names.map((n) => [n, 0])), used = new Map(fine)
  let fresh = 0, known = 0, once = 0, next = round
  const again = async (f: string, port: number) => {
    const [, name, seed] = /^\w+?-([\w-]+)-(\d+)\.txt$/.exec(f) ?? []; if (!name || !names.includes(name)) return
    const found = await look(name, Number(seed), port); await Bun.sleep(500); if (stopping) return
    for (const b of found) if (file(b, name)) fresh++; else known++
    if (found.length) rmSync(at('waiting', f))
    else { once++; renameSync(at('waiting', f), at('once', f)); console.log(`once   ${name} ${seed}: failed, and then did not: ${at('once', f)}`) }
  }
  const left = list('waiting')
  await Promise.all(Array.from({ length: Number(JOBS) }, async () => {
    let server: Server | undefined
    const port = async () => { if (!POSTGRES) return 0; if (!server || server.p.exitCode !== null) server = await postgres(POSTGRES); return server.port }
    for (let f; (f = left.shift());) await again(f, await port())
    while (Date.now() < until && !stopping) {
      let name: string; do name = names[next++ % names.length]!; while (busy.has(name))
      const { alone, count } = testers[name]!, turn = used.get(name)!, seed = (round + 1) * 10_000_000 + count * turn; used.set(name, turn + 1)
      if (alone) busy.add(name)
      const said = await run(name, seed, count, await port())
      if (said === null) fine.set(name, fine.get(name)! + count)
      else {
        await Bun.sleep(500); if (stopping) return // whoever stops us may have hit the server first
        // Saved before anything else is done, in case the round is stopped.
        const save = (s: number) => { const f = `${commit.slice(0, 10)}-${name}-${s}.txt`; writeFileSync(at('waiting', f), `${name} with seed ${s}, one of ${count} from ${seed}, code ${commit}, ${new Date().toISOString()}\nAgain: bun tools/hunt.ts again ${name} ${s}\n\n${said}`); return f }
        const seeds = await guilty(name, seed, count, said, await port()); if (stopping) return
        for (const f of seeds.map(save)) { await again(f, await port()); if (stopping) return }
      }
      busy.delete(name)
    }
  }))
  console.log(`round ${round}: ${[...fine].map(([n, c]) => `${n} ${c}`).join(', ')} seeds are fine; ${fresh} new bugs, known ones seen ${known} times, ${once} failed only once`)
  await clean(); process.exit(fresh ? 1 : 0)
}

function report() {
  const all = list('bugs').map((key) => ({ key, title: read(at('bugs', key, 'bug.txt')).split('\n')[0], seen: read(at('bugs', key, 'seen.txt')).split('\n').filter(Boolean).map((l) => l.split(' ')) })).sort((a, b) => b.seen.length - a.seen.length)
  console.log(`${all.length} bugs in ${at('bugs')}; bug.txt in each folder is the smallest example\n`)
  for (const b of all) console.log(`${b.key}  seen ${b.seen.length} times by ${[...new Set(b.seen.map((l) => l[2]))].join(', ')}, last ${b.seen.at(-1)?.[0]?.slice(0, 16)} with ${b.seen.at(-1)?.[1]}\n        ${b.title}`)
  for (const k of ['once', 'waiting']) console.log(`\n${k}: ${list(k).length}${list(k).slice(-20).map((f) => `\n  ${f}`).join('')}`)
}

const [what, name = '', seed = ''] = process.argv.slice(2)
if (!what) await hunt()
else if (what === 'report') report()
else if (what === 'again' && names.includes(name) && /^\d+$/.test(seed)) {
  build(); const found = await look(name, Number(seed), testers[name]!.postgres ? (await postgres(POSTGRES!)).port : 0); await clean()
  console.log(found.map((f) => `${f.title}\n\n${f.text}`).join('\n') || 'nothing wrong'); process.exit(found.length ? 1 : 0)
} else { console.log(`bun tools/hunt.ts, bun tools/hunt.ts report, or bun tools/hunt.ts again TESTER SEED, with one of ${names.join(', ')}`); process.exit(2) }

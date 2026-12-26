// Makes a workspace in which the cells of an app can use its tables, without changing the app: a copy of its Blood files,
// kept up to date, with the notebook beside it as one more package. Only .notes/cells.blood is written in the app itself;
// Blood does not look into folders that start with a dot.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { firstCells, tablesOf } from './schema.ts'

const here = import.meta.dir, vein = dirname(here)
const CAPS = '[.Clock, .Db, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio, .Tty]'
const SKIP = /(^|\/)(\.[^/]*|node_modules|build|dist|target)\//

export type Notebook = {
  /** Where `blood build` runs, and what it builds. */
  root: string; program: string
  /** The words after `blood test` that run the cells in the VM, with these values for the knobs. What they came to is in `parts` messages. */
  quick: (values: Map<string, string>, parts: number) => string[]
  cells: string
  /** What is watched, and what brings a change there into `root`. */
  watched: string[]; update: () => Promise<void>
  about: string
}

const read = (path: string) => readFileSync(path, 'utf8')
function write(path: string, text: string) {
  if (existsSync(path) && read(path) === text) return false
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return true
}

// Manifests

/** Without comments, which can hold anything. */
const bare = (text: string) => text.replace(/("(?:\\.|[^"\\])*")|\/\/.*/g, (_, quoted) => quoted ?? '')
/** What is between the bracket at `open` and the one that closes it. */
function inside(text: string, open: number) {
  let depth = 0
  for (const m of text.slice(open).matchAll(/"(?:\\.|[^"\\])*"|[[{(]|[\]})]/g)) {
    if ('[{('.includes(m[0])) depth++
    else if (']})'.includes(m[0]) && --depth === 0) return text.slice(open + 1, open + m.index)
  }
  throw Error('a bracket is not closed in a manifest')
}
function list(text: string, name: string) {
  const at = text.search(new RegExp(`(?<![\\w])${name}:\\s*\\[`))
  return at < 0 ? '' : inside(text, text.indexOf('[', at))
}
/** Every `Dep { ... }` or `Grant { ... }`. */
const items = (text: string, kind: string) => [...text.matchAll(new RegExp(`\\b${kind}\\s*\\{`, 'g'))].map((m) => `${kind} {${inside(text, m.index + m[0].length - 1)}}`)
const words = (text: string) => [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]!)
const nameOf = (text: string) => text.match(/\bname:\s*"([^"]+)"/)?.[1] ?? ''

// The app

type Member = { name: string; path: string; manifest: string }
type Table = { name: string; title: string }

function up(from: string, file: string) {
  for (let d = resolve(from); ; d = dirname(d)) {
    if (existsSync(join(d, file))) return d
    if (d === dirname(d)) return undefined
  }
}
const files = (folder: string) => [...new Bun.Glob('**/*').scanSync({ cwd: folder, dot: false })].filter((f) => !SKIP.test(f))

function members(root: string): Member[] {
  const file = join(root, 'workspace.blood')
  const patterns = existsSync(file) ? words(list(bare(read(file)), 'members')) : ['.']
  const paths = patterns.flatMap((p) => /[*?]/.test(p) ? [...new Bun.Glob(`${p}/package.blood`).scanSync({ cwd: root })].map(dirname) : [p])
  return [...new Set(paths)].filter((p) => existsSync(join(root, p, 'package.blood'))).map((path) => {
    const manifest = bare(read(join(root, path, 'package.blood')))
    return { name: nameOf(manifest), path, manifest }
  })
}

/** The structs with `@derive(vein.Table)` that another package can use. */
function tables(root: string, m: Member): Table[] {
  return files(join(root, m.path)).filter((f) => f.endsWith('.blood') && !/(_tests|_spec|(^|\/)tests|(^|\/)package)\.blood$/.test(f)).flatMap((f) => {
    const text = bare(read(join(root, m.path, f))), space = text.match(/^\s*namespace\s+([\w.]+)/m)?.[1] ?? m.name
    return [...text.matchAll(/@derive\(([^)]*)\)((?:\s*@[\w.]+(?:\([^)]*\))?)*)\s*(priv\s+)?(?:pub\s+)?struct\s+(\w+)/g)]
      .filter((t) => /\bvein\.Table\b/.test(t[1]!) && !t[3]).map((t) => ({ name: `${space}.${t[4]}`, title: t[4]! }))
  })
}

// The workspace

/** What each database needs. Only one of them is in a notebook: an app may have a package that does not go with the other. */
const DRIVERS = {
  sqlite: {
    deps: { 'sql.sqlite': '[.Clock, .Fs, .Stdio]' }, grants: [[['sql.sqlite', 'bsqlite'], ['.Clock', '.Fs', '.Stdio']]],
    without: 'fn on_sqlite(_file: str, mut _page: Page) -> bool fails { Wrong, sql.Error } { fail Wrong.Args("this notebook is for PostgreSQL") }\n\nfn on_sample(mut _page: Page) -> bool fails { sql.Error } { fail sql.Error.Usage }',
  },
  postgres: {
    deps: { 'sql.pg': '[.Clock, .Fs, .Net, .Random]', pg: '[.Clock, .Fs, .Net, .Random]' }, grants: [[['sql.pg', 'tls'], ['.Fs']], [['pg', 'tls.io'], ['.Fs', '.Net']]],
    without: 'fn on_postgres(_address: str, mut _page: Page) -> bool fails { Wrong, sql.Error } { fail Wrong.Args("this notebook is for SQLite") }',
  },
}

/** The grants of the app and those of the notebook. Blood takes one for each package, so what both name is joined. */
function grants(theirs: string[], ours: string[][][]) {
  const all = [...theirs]
  for (const [via, caps] of ours as [string[], string[]][]) {
    const i = all.findIndex((g) => words(list(g, 'via')).at(-1) === via.at(-1))
    if (i < 0) all.push(`Grant { via: [${via.map((v) => `"${v}"`).join(', ')}], caps: [${caps.join(', ')}] }`)
    else {
      const both = new Set([...(list(all[i]!, 'caps').match(/\.\w+/g) ?? []), ...caps])
      all[i] = all[i]!.replace(/\bcaps:\s*\[[^\]]*\]/, `caps: [${[...both].join(', ')}]`)
    }
  }
  return all
}

const PARTS = ['main.blood', 'page.blood', 'shown.blood', 'asked.blood', 'quick.blood']
/** The files of the notebook, under its name there: the app may have a package called notes. */
const renamed = (text: string) => text.replace(/^namespace notes$/m, 'namespace notebook')
/** The cells of a new notebook. */
const cellsOf = (all: Table[], of: string) => {
  const twice = (t: Table) => all.filter((o) => o.title === t.title).length > 1
  return firstCells(of, '', all.map((t) => ({ type: t.name, title: twice(t) ? t.name : t.title })))
}

async function lock(root: string) {
  for (const more of [['--offline'], []]) {
    const p = Bun.spawnSync(['blood', 'pkg', 'lock', ...more], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
    if (p.exitCode === 0) {
      const f = Bun.spawnSync(['blood', 'pkg', 'fetch', ...more], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
      if (f.exitCode === 0) return
    }
    if (!more.length) throw Error(`the packages of the notebook cannot be found:\n${p.stdout}${p.stderr}`)
  }
}

/** `database` is only read here when there is no app: its tables are then written into the first cells. */
export async function notebook(from: string, database: string | undefined): Promise<Notebook> {
  const kind = /^postgres(ql)?:\/\//.test(database ?? '') ? 'postgres' : 'sqlite', other = kind === 'postgres' ? 'sqlite' : 'postgres', driver = DRIVERS[kind]
  const near = up(from, 'package.blood'), root = up(from, 'workspace.blood') ?? near
  // In the folder of vein itself, the cells there run on sample rows.
  const sample = root === vein && (!near || near === here)
  const all = root && !sample ? members(root).filter((m) => !(root === vein && m.name === 'notes')) : []
  const found = root && !sample ? all.map((m) => ({ m, tables: tables(root, m) })).filter((x) => x.tables.length && /"vein"/.test(list(x.m.manifest, 'deps'))) : []
  // In the folder of one package, only its own tables.
  const nearest = found.filter((x) => near && resolve(root!, x.m.path) === near)
  const apps = nearest.length ? nearest : found
  if (!apps.length && !database && !sample) throw Error('there is no app with vein tables here, and no database is named:\n  vein-notes shop.db\n  vein-notes postgres://user:password@localhost:5432/shop')

  const home = sample ? here : nearest.length ? near! : apps.length ? root! : resolve(from)
  const cells = sample ? join(here, 'cells.blood') : join(home, '.notes', 'cells.blood')
  const cache = join(homedir(), '.cache', 'vein-notes', `${basename(home)}-${Bun.hash(home).toString(36)}-${kind}`)
  const beside = apps.length ? all : [{ name: 'vein', path: 'vein', manifest: '' }, { name: 'vein.pg', path: 'pg', manifest: '' }]
  const source = apps.length ? root! : vein
  if (!existsSync(cells)) {
    write(cells, apps.length ? cellsOf(apps.flatMap((x) => x.tables), basename(home)) : await tablesOf(database!))
  }
  // A package at the top of the app needs a folder of its own, for the notebook cannot be inside it.
  const place = (m: Member) => m.path === '.' ? 'app' : m.path

  /** Whether the vein of the app can name the fields of a query. It is asked once, for it takes as long as running the cells. */
  let fields: boolean | undefined
  const names = join(cache, 'notebook', 'names.blood')
  const namesOf = (known: boolean) => renamed(read(join(here, known ? 'names.blood' : 'older.txt')))

  let copied = new Set<string>()
  async function update() {
    const now = new Set<string>()
    for (const m of beside) for (const f of files(join(source, m.path))) {
      const a = join(source, m.path, f), b = join(place(m), f), to = join(cache, b), s = statSync(a, { throwIfNoEntry: false })
      if (!s?.isFile()) continue
      now.add(b)
      const old = statSync(to, { throwIfNoEntry: false })
      if (f === 'package.blood') { write(to, manifest(m, read(a))); continue }
      if (old && old.size === s.size && Math.abs(old.mtimeMs - s.mtimeMs) < 1) continue
      mkdirSync(dirname(to), { recursive: true })
      copyFileSync(a, to)
      utimesSync(to, s.atime, s.mtime)
    }
    for (const f of copied) if (!now.has(f)) rmSync(join(cache, f), { force: true })
    copied = now
    for (const f of PARTS) write(join(cache, 'notebook', f), renamed(read(join(here, f))))
    write(join(cache, 'notebook', `${kind}.blood`), renamed(read(join(here, `${kind}.blood`))))
    write(join(cache, 'notebook', `${other}.blood`), `namespace notebook\n\n${DRIVERS[other].without}\n`)
    write(join(cache, 'notebook', 'cells.blood'), renamed(read(cells)))
    write(join(cache, 'notebook', 'sample.blood'), sample ? renamed(read(join(here, 'sample.blood'))) : 'namespace notebook\n\nfn sample() needs { sql.Db } fails { sql.Error } { fail sql.Error.Usage }\n')

    const file = join(source, 'workspace.blood'), space = existsSync(file) ? bare(read(file)) : apps.length ? apps[0]!.m.manifest : ''
    const own = apps.length ? items(list(space, 'grants'), 'Grant') : []
    const pin = space.match(/\btoolchain:\s*"([^"]+)"/)?.[1]
    const workspace = `Workspace {
    members: [${[...beside.map(place), 'notebook'].map((p) => `"${p}"`).join(', ')}]
${pin ? `    toolchain: "${pin}"\n` : ''}    grants: [
        ${grants(own, driver.grants).join('\n        ')}
    ]
}
`
    write(join(cache, 'workspace.blood'), workspace)
    write(join(cache, 'notebook', 'package.blood'), notebookManifest())
    // Written last, so that what was interrupted is done again.
    const done = join(cache, '.locked'), key = [workspace, notebookManifest(), ...beside.map((m) => existsSync(join(source, m.path, 'package.blood')) ? read(join(source, m.path, 'package.blood')) : '')].join('\n')
    if (!existsSync(done) || read(done) !== key) {
      // Starting from the lock of the app keeps its versions.
      if (existsSync(join(source, 'package.lock'))) copyFileSync(join(source, 'package.lock'), join(cache, 'package.lock'))
      await lock(cache)
      write(done, key)
      fields = undefined
    }
    if (fields === undefined) {
      // Nothing can be looked up without this file.
      write(names, namesOf(false))
      fields = hasFields()
    }
    write(names, namesOf(fields))
  }

  /** The app's own manifest. Blood gives the `main` of a package that others use no access until it is named. */
  function manifest(m: Member, text: string) {
    if (m.path === '.') {
      // These are of the workspace, which this package had none of.
      text = bare(text).replace(/\btoolchain:\s*"[^"]*",?/, '')
      const at = text.search(/\bgrants:\s*\[/)
      if (at >= 0) { const open = text.indexOf('[', at); text = text.slice(0, at) + text.slice(open + inside(text, open).length + 2).replace(/^\s*,/, '') }
    }
    if (/\bentry:/.test(bare(text))) return text
    for (const f of files(join(source, m.path))) {
      if (!f.endsWith('.blood')) continue
      const code = bare(read(join(source, m.path, f)))
      if (/^pub fn main\(\)/m.test(code)) return text.replace(/^Package\s*\{/m, `Package {\n    entry: "${code.match(/^\s*namespace\s+([\w.]+)/m)?.[1] ?? m.name}.main"`)
    }
    return text
  }

  function notebookManifest() {
    const deps = new Map<string, string>()
    for (const x of apps) {
      for (const d of items(list(x.m.manifest, 'deps'), 'Dep')) {
        // What the app takes from a folder of its workspace is found by its name.
        if (['vein', 'vein.pg', 'sql', ...Object.keys(driver.deps)].includes(nameOf(d)) && !deps.has(nameOf(d))) deps.set(nameOf(d), d.replace(/,?\s*source:\s*\.Path\s*\{[^}]*\}/, ''))
      }
      deps.set(x.m.name, `Dep { name: "${x.m.name}", caps: ${CAPS}${/\bffi\b|allow_ffi/.test(all.map((m) => m.manifest).join()) ? ', allow_ffi: true' : ''} }`)
    }
    if (!apps.length) for (const v of ['vein', 'vein.pg']) deps.set(v, `Dep { name: "${v}", caps: [.Clock, .Random] }`)
    for (const [name, caps] of Object.entries({ sql: '[.Clock]', ...driver.deps })) if (!deps.has(name)) deps.set(name, `Dep { name: "${name}", source: .Blood, caps: ${caps} }`)
    return `Package {\n    name: "notebook"\n    entry: "notebook.main"\n    deps: [\n        ${[...deps.values()].join('\n        ')}\n    ]\n}\n`
  }

  function hasFields() {
    const p = Bun.spawnSync(['blood', 'show', 'vein.Query.params', '--sig'], { cwd: cache, stdout: 'pipe', stderr: 'pipe' })
    return p.exitCode === 0 && p.stdout.toString().includes('Query.params')
  }

  function quick(values: Map<string, string>, parts: number) {
    // Escaped as Blood does: JSON has the same for these, but not for a dollar.
    const word = (t: string) => JSON.stringify(t).replaceAll('$', '$$$$')
    const given = [...values].map(([name, value]) => `(${word(name)}, ${word(value)})`).join(', ')
    write(join(cache, 'notebook', 'quick_run_tests.blood'), `namespace notebook.quick_run_tests

${Array.from({ length: parts }, (_, i) => `test "part ${i}" { notebook.quick([${given}], .${kind === 'postgres' ? 'Postgres' : 'Sqlite'}, ${i}) }\n`).join('')}`)
    return ['notebook.quick_run_tests', '--engine', 'vm']
  }

  await update()
  return {
    root: cache, program: 'notebook.main', quick, cells, update,
    watched: sample ? [here, join(vein, 'vein'), join(vein, 'pg')] : apps.length ? [root!, dirname(cells)] : [dirname(cells)],
    about: sample ? 'sample rows' : apps.length ? apps.map((x) => x.m.name).join(', ') : basename(home),
  }
}

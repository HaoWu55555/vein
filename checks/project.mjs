// A throwaway workspace with vein and one program that uses it, and vein.pg unless `pg` is false.
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
const root = path.resolve(import.meta.dirname, '..')
const blood = process.env.BLOOD ?? path.join(process.env.HOME, '.blood/bin/blood')

export const project = (source, pg = true) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vein-'))
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(path.join(dir, 'app'))
  for (const lib of pg ? ['vein', 'pg'] : ['vein']) {
    const from = path.join(root, lib), to = path.join(dir, lib)
    mkdirSync(to)
    for (const f of readdirSync(from)) if (/^\w+\.blood$/.test(f) && !f.endsWith('_tests.blood') && f != 'package.blood') cpSync(path.join(from, f), path.join(to, f))
    // The tests stay behind, and so does what only they need.
    const manifest = readFileSync(path.join(from, 'package.blood'), 'utf8').split('\n').filter((l) => !/^\s*(toolchain|test_deps|test_caps|grants):/.test(l)).join('\n')
    writeFileSync(path.join(to, 'package.blood'), manifest)
  }
  writeFileSync(path.join(dir, 'app/package.blood'), 'Package { name: "app", deps: [Dep { name: "vein", source: .Path { path: "../vein" }, caps: [.Clock] }, ' + (pg ? 'Dep { name: "vein.pg", source: .Path { path: "../pg" }, caps: [.Clock, .Random] }, ' : '') + 'Dep { name: "sql", source: .Blood, caps: [.Clock] }] }\n')
  writeFileSync(path.join(dir, 'workspace.blood'), 'Workspace { members: ["vein", ' + (pg ? '"pg", ' : '') + '"app"], toolchain: "0.0.26" }\n')
  const write = (text) => writeFileSync(path.join(dir, 'app/app.blood'), text)
  const run = (...args) => { const at = Date.now(), r = spawnSync(blood, args, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 }); return { code: r.status, text: r.stdout + r.stderr, seconds: (Date.now() - at) / 1000 } }
  write(source)
  const lock = run('pkg', 'lock')
  if (lock.code) { console.log(lock.text); process.exit(1) }
  return { dir, write, run }
}

export const tables = `namespace app
@derive(vein.Table) pub struct Person { pub id: i64, pub name: str, pub age: i64, pub nick: Option<str> }
@derive(vein.Table) pub struct Pet { pub id: i64, pub owner_id: i64, pub name: str }
@derive(vein.Row) pub struct Owned { pub owner: str, pub pet: str }
@derive(vein.Params) pub struct ByName { pub name: str }
@derive(vein.Params) pub struct ByAge { pub age: i64 }
`

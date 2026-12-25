// constants.mjs [N]: how much N constant queries add to a build, and that the binary holds their finished SQL.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { project, tables } from './project.mjs'
const n = +(process.argv[2] ?? 100)
// Each joins two tables and has a condition and a name of its own.
const query = (i, how) => `pub fn made${i}() -> vein.Query<Owned> { Person.all().where({ p => p.age.ge(${i}i64) }).join(Pet.all()) { p, t => t.owner_id.eq(p.id).and(t.name.ne("pet number ${i}")) }.map { x => Owned.of(x.0.name, x.1.name) } }\n` + (how ? `const Q${i}: vein.Ready<Owned> = vein.ready(made${i}())\n` : '')
const program = (how) => tables + Array.from({ length: n }, (_, i) => query(i, how)).join('') +
  `pub fn main() -> u8 needs { std.sys.Stdio } {\n    try {\n${Array.from({ length: n }, (_, i) => `        std.sys.Stdio.write_out(${how ? `Q${i}` : `made${i}()`}.text(.Postgres)?)?`).join('\n')}\n        0\n    } catch { _ => 1 }\n}\n`
const time = (how) => {
  const p = project(program(how)), check = p.run('check'), build = p.run('build', 'app.main', '-o', path.join(p.dir, 'out'))
  if (check.code || build.code) { console.log((check.code ? check : build).text.slice(0, 3000)); process.exit(1) }
  const text = readFileSync(path.join(p.dir, 'out')).toString('latin1')
  return { check: check.seconds, build: build.seconds, held: text.includes('FROM "person" AS t0 JOIN "pet" AS t1 ON t1."owner_id" = t0."id" AND t1."name" <> $1 WHERE t0."age" >= $2') }
}
// One after the other: at the same time they would slow each other down.
const running = time(false), constant = time(true)
console.log(`${n} queries made while running: check ${running.check.toFixed(1)} s, build ${running.build.toFixed(1)} s`)
console.log(`${n} constant queries:          check ${constant.check.toFixed(1)} s, build ${constant.build.toFixed(1)} s`)
if (!constant.held || running.held) { console.log(`finished SQL in the binary: ${constant.held} for constants, ${running.held} for the others`); process.exitCode = 1 } else console.log('only the binary with constants holds finished SQL')

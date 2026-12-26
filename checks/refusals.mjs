// Wrong programs, and what the compiler must say about each. Each stands on a line of its own.
import { readFileSync } from 'node:fs'
import { project, tables } from './project.mjs'
const f = (name, body) => `pub fn ${name}() -> vein.Select<Person.Cols> { Person.all().where { p => ${body} } }`
const cases = [
  ['a column that is not there', f('a', 'p.agee.ge(18i64)'), /did you mean `age`/],
  ['a number for a text', f('b', 'p.name.eq(1i64)'), /type_argument/],
  ['a column of another type', f('c', 'p.name.eq(p.age)'), /type_argument/],
  ['a column that may be missing and a value of another type', f('d', 'p.nick.eq(1i64)'), /type_argument/],
  ['a column that may be missing and a column of another type', f('e', 'p.nick.eq(p.age)'), /type_argument/],
  ['a value that may be missing in eq', f('ea', 'p.nick.eq(Option.Some("x"))'), /type_mismatch|trait_impl/],
  ['no value for a column that is always there', f('eb', 'p.age.is(.None)'), /type_mismatch|unsupported_type|variant/],
  ['a condition that is not one', f('g', 'p.age'), /type_mismatch/],
  ['is_null of a column that is always there', f('h', 'p.age.is_null()'), /type_mismatch|dot_call/],
  ['a result with its fields of the wrong type', 'pub fn i() -> vein.Query<Owned> { Person.all().map { p => Owned.of(p.name, p.age) } }', /type_mismatch/],
  ['a result with a field left out', 'pub fn j() -> vein.Query<Owned> { Person.all().map { p => Owned.of(p.name) } }', /argument_arity_mismatch/],
  ['another result than promised', 'pub fn k() -> vein.Query<Owned> { Person.all().map { p => p.row() } }', /type_mismatch/],
  ['a missing value in a field that needs one', 'pub fn l() -> vein.Query<Owned> { Person.all().map { p => Owned.of(p.nick, p.name) } }', /type_mismatch/],
  ['the wrong parameters', 'pub fn m(s: vein.Stmt<ByName, Person>) -> Vec<Person> needs { sql.Db } fails { sql.Error } { s.all(ByAge { age: 1 })? }', /type_mismatch/],
  ['a statement with parameters run without them', 'pub fn n(s: vein.Stmt<ByName, Person>) -> Vec<Person> needs { sql.Db } fails { sql.Error } { s.all()? }', /argument_arity_mismatch/],
  ['a column of a left join as if it were there', 'pub fn o() -> vein.Query<Owned> { Person.all().left_join(Pet.all()) { p, t => t.owner_id.eq(p.id) }.map { x => Owned.of(x.0.name, x.1.name) } }', /no field|unknown_field|name/],
  ['a column of a left join for a field that needs a value', 'pub fn p() -> vein.Query<Owned> { Person.all().left_join(Pet.all()) { p, t => t.owner_id.eq(p.id) }.map { x => Owned.of(x.0.name, x.1.get { move t => t.name }) } }', /type_mismatch/],
  ['an update of a join', 'pub fn q() -> vein.Query<vein.Done> { Person.all().join(Pet.all()) { p, t => t.owner_id.eq(p.id) }.update({ x => [x.0.age.set(1i64)] }).done() }', /trait_impl/],
  ['a delete of a join', 'pub fn r() -> vein.Query<vein.Done> { Person.all().join(Pet.all()) { p, t => t.owner_id.eq(p.id) }.delete().done() }', /trait_impl/],
  ['a new value of another type', 'pub fn s() -> vein.Query<vein.Done> { Person.all().update({ p => [p.age.set("x")] }).done() }', /type_mismatch|trait_impl/],
  ['no value for a column that needs one', 'pub fn t() -> vein.Query<vein.Done> { Person.all().update({ p => [p.age.to(.None)] }).done() }', /type_mismatch/],
  ['a new row without one of its columns', 'pub fn u() -> vein.Query<vein.Done> { Pet.insert(Pet.New { id: 1, name: "x" }).done() }', /owner_id/],
  ['a new row with a column that the database fills in', 'pub fn v() -> vein.Query<vein.Done> { Note.insert(Note.New { id: 1, text: "x" }).done() }', /id/],
  ['the sum of a text', 'pub fn w() -> vein.Query<Option<i64>> { Person.all().total({ t => vein.one(t.sum { move p => p.name }) }) }', /trait_impl/],
  ['the largest of no rows as if there were one', 'pub fn x() -> vein.Query<i64> { Person.all().total({ t => vein.one(t.max { move p => p.age }) }) }', /type_mismatch/],
  ['a list for another type', f('y', 'p.age.in_list(["x"])'), /type_mismatch/],
  ['a subquery of another type', f('z', 'p.age.in_query(Pet.all().only { move t => t.name })'), /type_mismatch/],
  ['a combination of different rows', 'pub fn aa() -> vein.Query<Person> { Person.all().map({ p => p.row() }).union(Pet.all().map { t => t.row() }) }', /type_mismatch/],
  ['a number for a text in is', f('ec', 'p.name.is(1i64)'), /expected `str`, found `i64`/],
  ['an enum in eq', 'pub fn ed() -> vein.Select<Thing.Cols> { Thing.all().where { t => t.mood.eq(Mood.Happy) } }', /type_argument/],
  ['a value of another enum', 'pub fn bb() -> vein.Select<Thing.Cols> { Thing.all().where { t => t.mood.is(Size.Big) } }', /type_mismatch/],
  ['a text for an enum', 'pub fn cc() -> vein.Select<Thing.Cols> { Thing.all().where { t => t.mood.is("happy") } }', /type_mismatch/],
  ['an array of another type', 'pub fn ee() -> vein.Select<Thing.Cols> { Thing.all().where { t => vein.pg.has(t.tags, 1i64) } }', /type_mismatch|trait_impl/],
  ['a condition on an array for a column that is none', 'pub fn ff() -> vein.Select<Thing.Cols> { Thing.all().where { t => vein.pg.has(t.id, 1i64) } }', /type_mismatch|trait_impl/],
  ['a float for an exact number', 'pub fn dd() -> vein.Select<Thing.Cols> { Thing.all().where { t => t.price.eq(1.5f64) } }', /type_argument/],
]
// These stop an earlier stage, so each needs a check of its own.
const alone = [
  ['a constant with the parameters of another struct', 'pub fn of_age(s: ByAge.Slots) -> vein.Query<Person> { Person.all().where({ p => p.age.eq(s.age) }).map { p => p.row() } }\nconst BAD: vein.Stmt<ByName, Person> = vein.stmt(of_age(ByAge.slots()))\npub fn use_bad() -> vein.Stmt<ByName, Person> { BAD }', /requires_violation/],
  ['two fields for one column', '@derive(vein.Table) pub struct Twice { pub a: i64, @vein.Table(column: "a") pub b: i64 }', /two fields are the column `a`/],
  ['a table with an empty name', '@derive(vein.Table) @vein.Table(name: "") pub struct Empty { pub a: i64 }', /cannot be empty/],
  ['a table of an enum', '@derive(vein.Table) pub enum Kind { A, B }', /only be derived for a struct/],
  ['a row without fields', '@derive(vein.Row) pub struct Nothing {}', /at least one field/],
  ['an enum whose values have fields', '@derive(vein.Enum) pub enum Kind { A, B { n: i64 } }', /has no fields/],
  ['two values with one label', '@derive(vein.Enum) pub enum Kind { A, @vein.Enum(label: "a") B }', /two variants are `a`/],
  ['a table that the database fills in alone', '@derive(vein.Table) pub struct Auto { @vein.Table(auto: true) pub id: i64 }', /must not be `auto`/],
  ['a constant that sorts by a field that is not there', 'const BAD: vein.Ready<i64> = vein.ready(Person.all().only({ move p => p.id }).sort_by("id", .Asc))\npub fn use_bad() -> vein.Ready<i64> { BAD }', /requires_violation/],
  ['the name of a table on a field', '@derive(vein.Table) pub struct Odd { @vein.Table(name: "x") pub a: i64 }', /belongs on the struct/],
]
let bad = 0
const say = (ok, name, text) => { if (!ok) { bad++; console.log(`NOT AS EXPECTED: ${name}\n${text.slice(0, 1200)}\n`) } }
const more = `@derive(vein.Table) pub struct Note { @vein.Table(auto: true) pub id: i64, pub text: str }
@derive(vein.Enum, Copy) pub enum Mood { Happy, Sad }
@derive(vein.Enum, Copy) pub enum Size { Big, Small }
@derive(vein.Table) pub struct Thing { pub id: i64, pub mood: Mood, pub price: vein.pg.Decimal, pub tags: vein.pg.Array<str> }
`
const p = project(tables)
const fine = p.run('check'); say(fine.code == 0, 'the tables alone', fine.text)
p.write(readFileSync(new URL('../README.md', import.meta.url), 'utf8').match(/```blood\n([^]*?)```/)[1])
const example = p.run('check'); say(example.code == 0, 'the example of the README', example.text)
p.write(tables + more + cases.map((c) => c[1]).join('\n') + '\n')
const all = p.run('check', '--all-errors').text, first = (tables + more).split('\n').length
cases.forEach(([name, , want], i) => {
  const mine = all.split(/^(?=\[)/m).filter((x) => x.includes(`app.blood:${first + i}:`)).join('')
  say(want.test(mine), name, mine || 'accepted, or not reported:\n' + all)
})
for (const [name, text, want] of alone) { p.write(tables + text + '\n'); const r = p.run('check'); say(r.code != 0 && want.test(r.text), name, r.text || 'accepted') }
// What only PostgreSQL has is not there for a program that takes only vein. (In one workspace with vein.pg, Blood 0.0.23 lets
// every member use it, whatever its manifest says.)
const without = project(tables + '@derive(vein.Table) pub struct Bill { pub id: i64, pub total: vein.pg.Decimal }\n', false).run('check')
say(without.code != 0 && /vein\.pg/.test(without.text), 'vein.pg in a program that takes only vein', without.text || 'accepted')
console.log(bad ? `${bad} of ${cases.length + alone.length + 3} not as expected` : `all ${cases.length + alone.length + 1} wrong programs refused, each for its reason`)
process.exitCode = bad ? 1 : 0

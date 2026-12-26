# vein

Typed SQL queries for Blood, in the spirit of Quill, for PostgreSQL, blood-pg and SQLite. Queries are ordinary functions that you
can combine. A wrong column or type is a compile error, and a query in a `const` has its SQL written when the program is built.

```blood
namespace app

@derive(vein.Table)
pub struct Person { @vein.Table(auto: true) pub id: i64, pub name: str, pub age: i64, pub nick: Option<str> }

@derive(vein.Table)
@vein.Table(name: "pets")
pub struct Pet { pub id: i64, @vein.Table(column: "owner_id") pub owner: i64, pub name: str }

/// What a row of the result becomes.
@derive(vein.Row)
pub struct Owned { pub owner: str, pub pet: Option<str> }

/// What the query is given each time it runs.
@derive(vein.Params)
pub struct Search { pub name: str }

fn adults() -> vein.Select<Person.Cols> { Person.all().where { p => p.age.ge(18i64) } }

fn pets_of(s: Search.Slots) -> vein.Query<Owned> {
    adults()
        .where({ p => p.name.eq(s.name) })
        .left_join(Pet.all()) { p, t => t.owner.eq(p.id) }
        .sort({ x => [x.0.id.asc()] })
        .map { x => Owned.of(x.0.name, x.1.get { move t => t.name }) }
}

const PETS_OF: vein.Stmt<Search, Owned> = vein.stmt(pets_of(Search.slots()))

pub fn show(name: str) -> Vec<Owned> needs { sql.Db } fails { sql.Error } {
    PETS_OF.all(Search { name: name.clone() })?
}

pub fn birthday(name: str) -> u64 needs { sql.Db } fails { sql.Error } {
    Person.all().where({ p => p.name.eq(name) }).update({ p => [p.age.set(p.age.plus(1i64))] }).run()?
}
```

It runs on a database of Blood's `sql` package: `provide { sql.sqlite.Memory } { show("Ann")? }`, or `sql.pg.Open(...)` for
PostgreSQL. [example/](example) is a whole app: a list of tasks in blood-pg.

## Reading

| | |
|---|---|
| `T.all()` | All rows of a table |
| `where`, `where_some` | A condition; one that only counts when there is a value |
| `join`, `left_join` | Any query without `map` can be joined, also a table with itself or a join |
| `flat`, `flat4` | `x.0`, `x.1`, `x.2` instead of `x.0.0`, `x.0.1`, `x.1` after two or three joins |
| `sort`, `limit`, `offset` | `sort { p => [p.age.desc(), p.name.asc().nulls_last()] }` |
| `map`, `only` | What each row holds: `Owned.of(...)`, `p.row()` for a whole table, or `only` one value |
| `group`, then `having`, `sort`, `map` | `g.count()`, `sum`, `avg`, `min`, `max`, `count_distinct` ... |
| `total`, `count` | One row for all rows together |
| `exists`, `in_query`, `in_list` | Conditions with another query, which can use the columns of the query around it |
| `distinct`, `union`, `union_all`, `intersect`, `except` | After `map` |
| `sort_by(name, dir)` | Sorts by a field of the result whose name comes from a user. Only names of fields are accepted |

The functions work like those of a list, each on what the one before leaves: a `where` after a `limit` chooses among the rows within
the limit. `all()`, `one()` and `opt()` run a query, and `text(dialect)` shows its SQL.

Conditions: `is` and `is_not` a value, `p.state.is(.Done)`; `eq ne lt le gt ge like` with a value, a column or a parameter; `and or not`,
`vein.all_of` and `vein.any_of` for lists of them; `is_null`, `is_not_null`. To compute: `plus minus times`, `or_else`.

## Writing

```blood
Person.insert(Person.New { name: "Ann", age: 40, nick: .None }).returning_only({ move p => p.id }).one()?
Person.insert_all(people).or_ignore().run()?
Pet.insert(pet).or_update({ move p => p.id }) { old, new => [old.name.set(new.name)] }.run()?
Person.all().where({ p => p.age.lt(0i64) }).delete().run()?
RAISE.run_each(list_of_parameters)?
```

In an `update`, `to` gives a column a value, `t.state.to(.Done)` or `p.nick.to(.None)`, and `set` also takes what is computed.

`T.New` is a row without the columns marked `auto`, which the database fills in, and `x.as_new()` makes one of a `T`. `run` gives how
many rows changed; `returning` gives them. `insert_all` splits what is too much for one statement. It, `run_each` and `vein.Batch` do
all or nothing. For a transaction use `sql.tx { t => provide { sql.InTx(t.id()) } { ... } }`. An `update` or `delete` without `where` is
for the whole table.

## Types

Numbers, `bool`, `str`, `Vec<u8>` (bytes), and `Option` of any type for a column that may be missing. Also:

| PostgreSQL | Blood |
|---|---|
| an enum | an enum with `@derive(vein.Enum)` |
| `uuid` | `vein.Uuid` |
| `timestamptz`, `timestamp` | `std.time.Timestamp`, `std.time.DateTime` |
| `date`, `time` | `std.time.Date`, `std.time.TimeOfDay` |
| `jsonb` | `vein.Json<T>`, with `text_at` |

SQLite keeps these as text. For another type, implement `vein.Cell`. For anything else that SQL can do, write it yourself: values and
columns in it stay parameters and columns, but nobody checks the text or the type. `vein"length(${p.name})".typed<i64>()`, and
`.only_postgres()` after it if SQLite does not have it. In a group, `g.each { move p => p.name }` is the column for an aggregate
function of your own.

## Only on PostgreSQL

All that `vein` has works on both databases. What only PostgreSQL can do is in a package of its own, `vein.pg`: a program that
takes only `vein` cannot use any of it by mistake. (Blood 0.0.23 does not check this between members of one workspace.) Where such a
query does reach SQLite, it fails with `Usage`.

| | |
|---|---|
| `vein.pg.Decimal` | `numeric`: exact numbers of any length |
| `vein.pg.sum_exact(g) { move p => p.price }`, `total_exact` | Exact sums, of a group and in `total` |
| `vein.pg.Array<T>` | `T[]` |
| `vein.pg.has(p.tags, "x")`, `has_all`, `has_some`, `size` | Conditions on an array and its length |
| `vein.pg.any_of(p.id, ids)` | Like `in_list`, but the list can be a parameter of a finished query |
| `vein.pg.contains_json(p.address, vein.json(part))` | Searching in `jsonb` |

## Good to know

- Values never become part of the SQL text: they are always bound parameters.
- `p.age.is(18)`, but `p.age.ge(18i64)`: the right side of `eq`, `ge` and the like can also be a column, so Blood cannot guess the
  type of a number there.
- Functions that return one column take the columns with `move`: `only { move p => p.id }`. The compiler says so if you forget.
- A comparison with a missing value never holds: where `nick` is missing, neither `p.nick.eq("x")` nor `p.nick.ne("x")` does, and
  not `p.nick.eq("x").not()` either. `p.nick.is(.None)` finds those rows, and `p.nick.is_not(.Some("x"))` includes them.
- After a left join the right side is `x.1.get { move t => t.name }`, or `flat` for a column that may be missing anyway.
- When the compiler says of `eq` or `ge` that "this target takes 3 type arguments", the two sides have different types, or are enums.
- An enum has no `eq`: write `t.state.is(.Done)`, and `t.state.same_as(x.state)` for a parameter or another column. An array written in a condition needs its type: `vein.pg.Array<str> { items: ["a"] }`.
- `vein.ready` finishes a query for a `const`, and `vein.stmt` one with parameters. What is wrong with one, such as the parameters of
  another struct, then stops the build. A query that is run without them fails with `Usage`.
- A table is named after its struct (`OrderLine` is `order_line`) unless `@vein.Table(name: "...")` says otherwise. Names are always
  quoted, so in PostgreSQL capitals count.
- SQLite and PostgreSQL differ in what comes first of missing values (say `nulls_first` or `nulls_last`) and in `like`, which takes
  `a` and `A` for the same in SQLite.
- Blood's own SQLite, which `sql.sqlite` is, cannot run an `exists` that uses a second column of the query around it, and fails with
  `Usage`. PostgreSQL and SQLite itself can.
- Blood's PostgreSQL client says of its TLS and passwords that they are unaudited and not for production.

## Asking questions of data

`vein-notes` is a notebook for any app that uses vein. In the folder of the app, it opens a page with a cell for each of its tables,
and queries can use all that the app has: `page.show("Late", shop.Invoice.all().where { ... }.map { ... })`. Nothing is set up, and
nothing in the app changes but `.notes/cells.blood`, where the cells are. It needs Bun.

    ln -s "$PWD/notes/watch.ts" ~/.local/bin/vein-notes      # once
    vein-notes                                               # the database is DATABASE_URL, also from the app's .env
    vein-notes shop.db                                       # or a SQLite file, or postgres://user:password@host/name

Where there is no app, the structs are written from the tables of the database. The database is only read.

| What changes | What happens |
|---|---|
| A slider or a choice: `let age = page.int("age", 18, min: 0, max: 100)`, `page.float`, `page.text` | The cells run again, without building: some milliseconds |
| The rows in a SQLite file, by another program | The same. For PostgreSQL there is "Run again" |
| The code of the cells, on the page or in another editor, or that of the app | The new rows come after about half a second. A few seconds later the program is built, and the sliders follow the new code. While it does not compile, the last rows stay |

The rows are first because Blood's VM runs the cells without building: it only has to tell the SQL and its parameters, and the program
from before asks the database. A cell that uses the database itself, as with `.all()?`, waits for the build.

It is built in a copy of the app in `~/.cache/vein-notes`. In this folder, `bun notes/watch.ts` shows `notes/cells.blood` on sample rows.

## Not there

Lazy relations, tracking of changes and migrations, on purpose. Not yet: window functions, `WITH`, right and full joins, `FOR UPDATE`,
inserts from a query, arrays of more than one dimension, a schema before the name of a table, and results that come row by row.

## Checks

`./check.sh` runs everything here, and `BLOOD_PG=/path/to/pgd ./check.sh` also on blood-pg. It needs Blood 0.0.23 and Node.
`checks/on-5950x.sh` runs the live checks on PostgreSQL 17.5.

| | |
|---|---|
| `vein/text_tests.blood` | The SQL of each kind of query, letter by letter |
| `vein/types_tests.blood`, `vein/sqlite_tests.blood` | Reading and writing values, and queries on SQLite |
| `pg/pg_tests.blood` | The same for `vein.pg`, and that SQLite is refused |
| `vein/laws_tests.blood`, `pg/laws_tests.blood` | What must hold for every value, tried with random ones: each comes back as it was, junk is refused, and no value changes the SQL |
| `vein/fake_tests.blood` | What is sent to each database, and what is not, seen from a layer in its place |
| `vein/model_tests.blood` | Every change in every state of a small table, on SQLite and in a model |
| `live/` | Changes, types and choices on a real database, and random queries and changes that must give the same rows as plain lists. What fails is made as small as possible |
| `checks/example.sh` | The example app, and all that it prints |
| `checks/refusals.mjs` | Wrong programs, and what the compiler says about each; the example above must compile |
| `tools/hunt.ts` | Runs the random ones again and again with new seeds while a machine is idle, and keeps each bug once: see its first lines. It needs Bun |
| `checks/constants.mjs` | The time that 100 constant queries take, and that the binary holds their SQL |

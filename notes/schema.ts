// Writes the first cells of a notebook. For a database without an app, also the structs of its tables, from its schema.
import { Database } from 'bun:sqlite'
import { SQL } from 'bun'

type Column = { name: string; type: string; missing: boolean; labels?: string[] }

export function firstCells(of: string, structs: string, tables: { type: string; title: string }[]) {
  return `/// Questions asked of ${of}. Each \`page.show\` is a cell, and all of them run on every save.
namespace notebook
${structs}
fn cells(mut page: Page) needs { sql.Db, std.sys.Stdio } {
    // A slider: moving it runs the cells again without building.
    let rows = page.int("rows", 10, min: 1, max: 200).to_u64()
${tables.map((t) => `    page.show("${t.title}", ${t.type}.all().limit(rows).map { x => x.row() })`).join('\n')}
}
`
}

const WORDS = new Set('as break catch const continue defer else enum errdefer extern fail fails false fn for from if impl in is let layer linear loop match move mut namespace needs priv provide pub return self service struct test trait true try type use view where while'.split(' '))
const pascal = (s: string) => s.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('').replace(/^(\d)/, 'T$1')
/** How vein names a table after its struct. */
const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()

const POSTGRES: Record<string, string> = {
  int2: 'i16', int4: 'i32', int8: 'i64', float4: 'f32', float8: 'f64', bool: 'bool', text: 'str', varchar: 'str', bpchar: 'str', bytea: 'Vec<u8>',
  uuid: 'vein.Uuid', timestamptz: 'std.time.Timestamp', timestamp: 'std.time.DateTime', date: 'std.time.Date', time: 'std.time.TimeOfDay', numeric: 'vein.pg.Decimal',
}
/** SQLite's own rules for what a declared type means. */
function sqlite(declared: string) {
  const t = declared.toUpperCase()
  if (t.includes('BOOL')) return 'bool'
  if (t.includes('INT')) return 'i64'
  if (/CHAR|CLOB|TEXT|DATE|TIME|JSON|UUID/.test(t)) return 'str'
  if (/REAL|FLOA|DOUB|NUM|DEC/.test(t)) return 'f64'
  return t === '' || t.includes('BLOB') ? 'Vec<u8>' : undefined
}

function struct(table: string, columns: Column[], typed: (c: Column) => string | undefined, used: Set<string>) {
  let name = pascal(table) || 'Table'
  while (used.has(name)) name += '2'
  used.add(name)
  const fields = columns.map((c) => {
    const type = typed(c)
    if (!type) return `    // ${JSON.stringify(c.name)} is of type ${c.type}, for which there is nothing here yet`
    let field = c.name.replace(/\W/g, '_').replace(/^(\d)/, '_$1')
    if (WORDS.has(field)) field += '_'
    return `    ${field === c.name ? '' : `@vein.Table(column: ${JSON.stringify(c.name)}) `}pub ${field}: ${c.missing ? `Option<${type}>` : type}`
  })
  if (!fields.some((f) => !f.trimStart().startsWith('//'))) return undefined
  return { name, title: table, text: `\n@derive(vein.Table)\n${snake(name) === table ? '' : `@vein.Table(name: ${JSON.stringify(table)})\n`}pub struct ${name} {\n${fields.join('\n')}\n}\n` }
}

/** The first cells for the tables of `database`, a SQLite file or a postgres:// address. */
export async function tablesOf(database: string) {
  const used = new Set<string>(['Page', 'Knob', 'Choice', 'Broken', 'Shown', 'Whole', 'Real', 'Wrong'])
  const enums = new Map<string, string>()
  let all: { name: string; title: string; text: string }[], of: string
  if (/^postgres(ql)?:\/\//.test(database)) {
    const sql = new SQL(database, { max: 1 })
    try {
      const rows = await sql.unsafe(`SELECT c.table_name AS "table", c.column_name AS name, c.udt_name AS type, c.is_nullable AS missing FROM information_schema.columns c
        JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
        WHERE c.table_schema = 'public' AND t.table_type IN ('BASE TABLE', 'VIEW') ORDER BY c.table_name, c.ordinal_position`) as { table: string; name: string; type: string; missing: string }[]
      const labels = await sql.unsafe(`SELECT t.typname AS type, e.enumlabel AS label FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid ORDER BY t.typname, e.enumsortorder`) as { type: string; label: string }[]
      for (const [type, own] of Map.groupBy(labels, (l) => l.type)) {
        // vein writes a variant in small letters, so only such labels can be variants.
        if (own.every((l) => snake(pascal(l.label)) === l.label && snake(pascal(type)) === type) && !used.has(pascal(type))) {
          used.add(pascal(type))
          enums.set(type, `\n@derive(vein.Enum, Copy)\npub enum ${pascal(type)} { ${own.map((l) => pascal(l.label)).join(', ')} }\n`)
        }
      }
      const typed = (c: Column) => POSTGRES[c.type] ?? (enums.has(c.type) ? pascal(c.type) : c.type.startsWith('_') && POSTGRES[c.type.slice(1)] ? `vein.pg.Array<${POSTGRES[c.type.slice(1)]}>` : undefined)
      all = [...Map.groupBy(rows, (r) => r.table)].flatMap(([table, own]) => struct(table, own.map((r) => ({ name: r.name, type: r.type, missing: r.missing === 'YES' })), typed, used) ?? [])
      of = new URL(database).pathname.slice(1)
    } finally { await sql.end() }
  } else {
    const db = new Database(database, { readonly: true })
    try {
      const names = db.query(`SELECT name FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name`).all() as { name: string }[]
      all = names.flatMap(({ name }) => {
        const own = db.query(`SELECT name, type, "notnull" AS filled, pk FROM pragma_table_info(?)`).all(name) as { name: string; type: string; filled: number; pk: number }[]
        return struct(name, own.map((c) => ({ name: c.name, type: c.type, missing: !c.filled && !c.pk })), (c) => sqlite(c.type), used) ?? []
      })
    } finally { db.close() }
    of = database.split('/').at(-1)!
  }
  if (!all.length) throw Error(`there are no tables in ${of}`)
  return firstCells(of, [...enums.values(), ...all.map((t) => t.text)].join(''), all.map((t) => ({ type: t.name, title: t.title })))
}

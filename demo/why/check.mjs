// node check.mjs: starts a new database and the app, and compares what it says with what a model of the shop says.
// PGD=/path/to/pgd says which blood-pg; without it, the one in a folder blood-pg next to vein.
import { spawn } from 'node:child_process'; import { mkdtempSync, rmSync } from 'node:fs'; import net from 'node:net'; import { tmpdir } from 'node:os'; import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'; const here = import.meta.dirname, dir = mkdtempSync(join(tmpdir(), 'why-')), running = []
const free = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)) }) })
const start = (file, args, ready) => new Promise((done, fail) => { const p = spawn(file, args); running.push(p); let out = ''
  const more = (d) => { out += d; if (out.includes(ready)) done(p) }; p.stdout.on('data', more); p.stderr.on('data', more); p.on('error', fail); p.on('exit', (c) => fail(new Error(`${file} ended with ${c}: ${out}`))) })
/** Whole numbers from 0 to n - 1 that a seed gives again (mulberry32). */
const random = (seed) => { let x = Number(seed) * 7919 + 1; return (n) => { x = (x + 0x6d2b79f5) | 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return Math.floor(((t ^ (t >>> 14)) >>> 0) / 4294967296 * n) } }
/** One statement on a connection of its own, past the app. */
const past = (port, statement) => new Promise((done, fail) => {
  const s = net.connect(port, '127.0.0.1'), word = (kind, text) => { const b = Buffer.from(text + '\0'), h = Buffer.alloc(5); h.write(kind); h.writeInt32BE(b.length + 4, 1); return Buffer.concat([h, b]) }
  const who = Buffer.from('user\0postgres\0database\0postgres\0\0'), head = Buffer.alloc(8); head.writeInt32BE(who.length + 8); head.writeInt32BE(196608, 4)
  let all = Buffer.alloc(0), asked = false; s.on('error', fail); s.write(Buffer.concat([head, who]))
  s.on('data', (d) => { all = Buffer.concat([all, d])
    for (let n; all.length >= 5 && all.length >= (n = 1 + all.readInt32BE(1)); all = all.subarray(n)) {
      const kind = String.fromCharCode(all[0])
      if (kind === 'E') { s.destroy(); return fail(new Error(all.toString('utf8', 5, n))) }
      if (kind === 'Z') { if (asked) { s.destroy(); return done() } asked = true; s.write(word('Q', statement)) }
    } })
})
let bad = 0, good = 0
const is = (what, got, want) => { if (isDeepStrictEqual(got, want)) good++; else { bad++; console.log(`WRONG ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`) } }

try {
  const db = await free(), web = await free()
  await start(process.env.PGD ?? join(here, '../../../blood-pg/build/pgd'), [join(dir, 'shop.db'), `${db}`], 'listening')
  await start(join(here, 'build/why'), [`${db}`, `${web}`, join(here, 'build/page')], 'http://')
  const heard = { 1: '', 2: '', 3: '' }
  const ask = async (viewer, path, body) => { const r = await fetch(`http://127.0.0.1:${web}/api/invoices${path}`, { method: body ? 'POST' : 'GET', headers: { 'X-Viewer': viewer, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
    const text = await r.text(); heard[viewer] += text; return { status: r.status, json: r.ok && text ? JSON.parse(text) : null } }
  const why = async (viewer, id, what) => (await ask(viewer, `/${id}/why/${what}`)).json
  const [ann, bob, sam] = [1, 2, 3], ALL = ['total', 'items', 'discount', 'shipping', 'state', 'refund']

  // The three questions of the demo.
  is('total', (await why(ann, 1001, 'total')).steps, [{ text: '3 items', amount: 45000, holds: null, ask: 'items' }, { text: 'Discount of 10%', amount: -4500, holds: null, ask: 'discount' }, { text: 'Shipping', amount: 700, holds: null, ask: 'shipping' }])
  is('refund', await why(ann, 1001, 'refund'), { answer: 'It cannot be refunded: 1 of 3 conditions does not hold.', at: null, note: null,
    steps: [{ text: 'It was paid', amount: null, holds: true, ask: 'state' }, { text: 'It was not refunded before', amount: null, holds: true, ask: null }, { text: 'It was ordered 34 days ago, and the limit is 30', amount: null, holds: false, ask: null }] })
  const told = await why(sam, 1001, 'discount'), mild = await why(ann, 1001, 'discount')
  is('discount for support', [told.answer, told.note], ['Sam in support changed it from 15% to 10%.', '15% was the spring offer, which ended before this order'])
  is('discount for the customer', [mild.answer, mild.note], ['Our support team changed it from 15% to 10%.', null])
  is('it was a moment ago', Math.abs(Date.now() - new Date(told.at.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'))) < 60000, true)
  is('state', (await why(ann, 1001, 'state')).answer, 'You changed it from open to paid.')
  is('never changed', (await why(sam, 1001, 'shipping')).answer, 'Mia in support wrote the invoice, and it has been $7 ever since.')

  // What somebody may not see or do.
  is('own invoices only', [(await ask(ann, '')).json.map((i) => i.id), (await ask(bob, '')).json.map((i) => i.id)], [[1001, 1002, 1003], [1004]])
  for (const what of ALL) is(`Ann asks for ${what} of Bob`, (await ask(ann, `/1004/why/${what}`)).status, 404)
  is('no such person', (await ask(99, '').catch(() => ({}))).status, 403)
  is('a customer sets no discount', (await ask(ann, '/1003/discount', { percent: 99 })).status, 403)
  is('Bob cannot pay or refund for Ann', [(await ask(bob, '/1003/pay', {})).status, (await ask(bob, '/1002/refund', {})).status], [409, 409])
  is('not a percentage', (await ask(sam, '/1003/discount', { percent: 101 })).status, 422)
  is('no other files', (await fetch(`http://127.0.0.1:${web}/..%2f..%2fcheck.mjs`)).status, 400)

  // Random changes: the last real change is told, also when a value comes back or is set to what it is.
  const pick = random(process.env.SEED ?? 1); let now = 5, last = null, spent = 0
  const sum = (d) => 20600 - Math.floor((20600 * d + 50) / 100)
  for (let k = 0; k < 40; k++) {
    const to = [0, 5, 10, 33][pick(4)], note = `note ${k}`
    is('changed', (await ask(sam, '/1003/discount', { percent: to, note })).status, 204)
    if (to !== now) { last = [`Sam in support changed it from ${now}% to ${to}%.`, note]; now = to }
    const t = performance.now(), a = await why(sam, 1003, 'discount'); spent = performance.now() - t
    is(`change ${k}`, [a.answer, a.note], last ?? ['Mia in support wrote the invoice, and it has been 5% ever since.', null])
    const total = await why(ann, 1003, 'total'), card = (await ask(ann, '')).json.find((i) => i.id === 1003)
    is(`sum ${k}`, [card.total, total.steps.reduce((n, s) => n + s.amount, 0)], [sum(now), sum(now)])
  }
  // One that is older than many others: each step back costs a comparison.
  const t = performance.now(); is('old', (await why(ann, 1002, 'state')).answer, 'You changed it from open to paid.')
  console.log(`the newest change: ${spent.toFixed(0)} ms; one with 40 commits after it: ${(performance.now() - t).toFixed(0)} ms`)

  // Changes while others ask: no answer may mix two moments.
  const both = await Promise.all([...Array(30)].map(async (_, k) => k % 3 ? why(sam, 1003, 'discount') : ask(sam, '/1003/discount', { percent: k % 2 ? 50 : 60, note: '' }).then(() => null)))
  for (const a of both) if (a) is(`meanwhile: ${a.answer}`, /^(Sam|Mia) in support/.test(a.answer) && !/from (\d+)% to \1%/.test(a.answer), true)

  // The page, the change and the explanation agree on refunds.
  const agree = async () => { for (const i of (await ask(sam, '')).json) { const a = await why(sam, i.id, 'refund'); is(`refund of ${i.id}`, a.steps.every((s) => s.holds), i.can_refund) } }
  await agree()
  is('refunds', [(await ask(ann, '/1001/refund', {})).status, (await ask(ann, '/1002/refund', {})).status, (await ask(ann, '/1002/refund', {})).status, (await ask(ann, '/1003/refund', {})).status], [409, 204, 409, 409])
  is('after it', (await why(ann, 1002, 'state')).answer, 'You changed it from paid to refunded.'); await agree()

  // A change that came past the app is not blamed on anybody.
  await past(db, 'UPDATE invoice SET shipping = 900 WHERE id = 1001')
  is('outside', (await why(sam, 1001, 'shipping')).answer, 'Somebody outside of this app changed it from $7 to $9.')
  for (const id of [1001, 1002, 1003]) for (const what of ALL) await why(ann, id, what)
  is('customers never hear names or notes of the team', /Sam|Mia|spring|note \d/.test(heard[1] + heard[2]), false)
} catch (e) { bad++; console.log(e) } finally { for (const p of running) { p.removeAllListeners('exit'); p.kill() } rmSync(dir, { recursive: true, force: true }) }
console.log(`${good} right, ${bad} wrong`); process.exit(bad ? 1 : 0)

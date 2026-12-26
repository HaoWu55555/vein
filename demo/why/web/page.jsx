import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

const PEOPLE = [{ id: 1, name: 'Ann', role: 'customer' }, { id: 2, name: 'Bob', role: 'customer' }, { id: 3, name: 'Sam', role: 'support' }]
const Viewer = createContext(null)
const NAMES = { open: 'Not paid', paid: 'Paid', refunded: 'Refunded' }

const money = (cents) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0 })
const when = (at) => new Date(at.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })

async function ask(viewer, path, body) {
  const r = await fetch('/api/invoices' + path, { method: body ? 'POST' : 'GET', headers: { 'X-Viewer': viewer, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  if (!r.ok) throw new Error({ 403: 'Only support can do that.', 409: 'That is not possible for this invoice now.', 422: 'That is not a number from 0 to 100.' }[r.status] ?? 'Something went wrong. Try again.')
  const text = await r.text()
  return text ? JSON.parse(text) : null
}

/** Any value that can say why: <Why of="total" invoice={1001}>$412</Why>. All that it needs is on the server. */
function Why({ of, invoice, children, label }) {
  const [open, setOpen] = useState(false)
  return <span className="why">
    <button className="value" aria-expanded={open} aria-label={label && `${label}. Why?`} onClick={() => setOpen(!open)}>{children}<i aria-hidden="true">why?</i></button>
    {open && <Explained of={of} invoice={invoice} />}
  </span>
}

function Explained({ of, invoice }) {
  const { viewer, version } = useContext(Viewer)
  const [answer, setAnswer] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let current = true
    ask(viewer, `/${invoice}/why/${of}`).then((a) => { if (current) { setAnswer(a); setError(null) } }, (e) => current && setError(e.message))
    return () => { current = false }
  }, [viewer, version, invoice, of])
  if (error) return <div className="answer" role="alert">{error}</div>
  if (!answer) return <div className="answer">Looking…</div>
  return <div className="answer">
    <p>{answer.answer}</p>
    {answer.at && <p className="at">{when(answer.at)}</p>}
    {answer.note && <blockquote>{answer.note}</blockquote>}
    {answer.steps.length > 0 && <ul>{answer.steps.map((s) => <Step key={s.text} step={s} invoice={invoice} />)}</ul>}
  </div>
}

function Step({ step, invoice }) {
  const [open, setOpen] = useState(false)
  return <li className={step.holds === false ? 'fails' : undefined}>
    <div className="step">
      {step.holds != null && <span className="mark" role="img" aria-label={step.holds ? 'holds' : 'does not hold'}>{step.holds ? '✓' : '✗'}</span>}
      <span>{step.text}</span>
      {step.ask && <button className="more" aria-expanded={open} aria-label={`${step.text}. Why?`} onClick={() => setOpen(!open)}>why?</button>}
      {step.amount != null && <b>{money(step.amount)}</b>}
    </div>
    {open && <Explained of={step.ask} invoice={invoice} />}
  </li>
}

function Invoice({ i, support, act }) {
  const [percent, setPercent] = useState(''), [note, setNote] = useState('')
  const change = async (e) => { e.preventDefault(); if (await act(i.id, 'discount', { percent: Number(percent), note })) { setPercent(''); setNote('') } }
  return <article>
    <header><h2>Invoice {i.id}</h2><span>{support && `${i.customer}, `}ordered {i.ordered}</span></header>
    <table><tbody>
      {i.lines.map((l) => <tr key={l.what}><td>{l.count > 1 && `${l.count} × `}{l.what}</td><td>{money(l.amount)}</td></tr>)}
    </tbody></table>
    <dl>
      <dt>Discount</dt><dd><Why of="discount" invoice={i.id} label={`Discount ${i.discount}%`}>{i.discount}%</Why></dd>
      <dt>Shipping</dt><dd><Why of="shipping" invoice={i.id} label={`Shipping ${money(i.shipping)}`}>{money(i.shipping)}</Why></dd>
      <dt>Status</dt><dd><Why of="state" invoice={i.id} label={`Status ${NAMES[i.state]}`}>{NAMES[i.state]}</Why></dd>
      <dt className="total">Total</dt><dd className="total"><Why of="total" invoice={i.id} label={`Total ${money(i.total)}`}>{money(i.total)}</Why></dd>
    </dl>
    <footer>
      {i.state === 'open' && !support && <button className="act" onClick={() => act(i.id, 'pay', {})}>Pay {money(i.total)}</button>}
      {i.can_refund
        ? <><button className="act" onClick={() => act(i.id, 'refund', {})}>Refund</button><Why of="refund" invoice={i.id} label="Refund possible">Possible</Why></>
        : <Why of="refund" invoice={i.id} label="No refund">No refund</Why>}
    </footer>
    {support && i.state === 'open' && <form onSubmit={change}>
      <label>New discount, % <input type="number" min="0" max="100" required value={percent} onChange={(e) => setPercent(e.target.value)} /></label>
      <label className="note">Note for the team <input value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <button className="act">Change</button>
    </form>}
  </article>
}

function Page() {
  const [viewer, setViewer] = useState(1), [version, setVersion] = useState(0)
  const [list, setList] = useState(null), [error, setError] = useState(null)
  const load = useCallback(() => ask(viewer, '').then((l) => { setList(l); setVersion((v) => v + 1) }, (e) => setError(e.message)), [viewer])
  useEffect(() => { load() }, [load])
  const act = async (id, what, body) => {
    try { await ask(viewer, `/${id}/${what}`, body); setError(null); await load(); return true } catch (e) { setError(e.message); return false }
  }
  const support = PEOPLE.find((p) => p.id === viewer).role === 'support'
  return <Viewer value={{ viewer, version }}>
    <header className="top">
      <h1>Invoices</h1>
      <fieldset><legend>Looking as</legend>{PEOPLE.map((p) => <button key={p.id} aria-pressed={p.id === viewer} onClick={() => { setError(null); setList(null); setViewer(p.id) }}>{p.name}<small>{p.role}</small></button>)}</fieldset>
    </header>
    {error && <p className="error" role="alert">{error}</p>}
    <main>{list?.map((i) => <Invoice key={`${viewer}-${i.id}`} i={i} support={support} act={act} />)}</main>
  </Viewer>
}

createRoot(document.getElementById('root')).render(<Page />)

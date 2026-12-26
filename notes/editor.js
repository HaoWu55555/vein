// The editor of page.html: a text field without colors of its own, over the same text with them. It is saved to cells.blood
// when typing pauses. `make`, `$`, `build`, `socket` and `draw` are those of the page.

const text = $('text')
/** What the file holds, as far as this page knows. `raw` is with the line ends of Windows, which a text field drops. */
let file, raw
/** What was sent to be saved and is not answered yet. */
let sent
/** Whether the file was changed elsewhere while there was something unsaved here. */
let clash = false
let wait
const changed = () => file !== undefined && text.value !== file

const TOKEN = /(\/\/.*)|("(?:\\.|[^"\\])*"?)|\b(\d[\w.]*)|\b(as|break|catch|const|continue|defer|else|enum|fail|fails|false|fn|for|from|if|impl|in|is|let|layer|linear|match|move|mut|namespace|needs|priv|provide|pub|return|struct|test|trait|true|try|while)\b/g
function colored(line) {
  const out = make('span', { className: 'line' })
  let at = 0
  for (const m of line.matchAll(TOKEN)) {
    out.append(line.slice(at, m.index), make('span', { className: m[1] ? 'remark' : m[2] ? 'string' : m[3] ? 'digit' : 'word', textContent: m[0] }))
    at = m.index + m[0].length
  }
  out.append(line.slice(at))
  return out
}

function paint() {
  // Text between three quotes, such as SQL, has one color.
  let inside = false
  const lines = text.value.split('\n')
  $('colors').replaceChildren(...lines.map((line) => {
    const turns = line.split('"""').length % 2 === 0, whole = inside || turns
    if (turns) inside = !inside
    return whole ? make('span', { className: 'line string', textContent: line }) : colored(line)
  }))
  $('lines').replaceChildren(...lines.map((_, i) => make('span', { textContent: i + 1 })))
  mark()
}

/** Marks the lines that the compiler names, while the text is still the one that it saw. */
function mark() {
  const wrong = new Set(changed() ? [] : [...(build.error ?? '').matchAll(/--> (?:notes|notebook)\/cells\.blood:(\d+)/g)].map((m) => +m[1] - 1))
  for (const id of ['lines', 'colors']) [...$(id).children].forEach((e, i) => e.classList.toggle('wrong', wrong.has(i)))
}

function tellSaved() {
  $('clash').hidden = !clash
  $('saved').textContent = file === undefined ? '' : clash ? 'not saved' : changed() ? 'typing…' : 'saved'
}

function save() {
  clearTimeout(wait)
  if (!changed() || clash || sent !== undefined || socket.readyState !== 1) return
  sent = text.value
  socket.send(JSON.stringify({ save: sent, from: raw }))
}
function later() {
  clearTimeout(wait)
  wait = setTimeout(save, 500)
}

/** The file as it is now: saved from here, or changed by another editor. */
function received(now) {
  const next = now.replace(/\r\n?/g, '\n'), known = next === sent || now === raw
  if (!changed() || next === text.value) {
    if (text.value !== next) {
      const { selectionStart, selectionEnd } = text
      text.value = next
      text.setSelectionRange(selectionStart, selectionEnd)
    }
    clash = false
  } else if (!known) clash = true
  file = next
  raw = now
  sent = undefined
  if (changed()) later()
  paint()
  tellSaved()
}

text.oninput = () => { paint(); tellSaved(); later() }
text.onkeydown = (e) => {
  // This way of putting text in is old, but the only one that Undo knows of.
  const put = (s) => { e.preventDefault(); document.execCommand('insertText', false, s) }
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.isComposing
  if (e.key === 'Escape') text.blur()
  else if (e.key === 'Tab' && plain) put('    ')
  else if (e.key === 'Enter' && plain) {
    const before = text.value.slice(0, text.selectionStart), line = before.slice(before.lastIndexOf('\n') + 1)
    put(`\n${line.match(/^ */)[0]}${/[{([]$/.test(line.trimEnd()) ? '    ' : ''}`)
  }
}
addEventListener('keydown', (e) => { if (e.key === 's' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save() } })
addEventListener('beforeunload', (e) => { if (changed()) e.preventDefault() })
$('theirs').onclick = () => { text.value = file; clash = false; paint(); tellSaved() }
$('mine').onclick = () => { clash = false; tellSaved(); save() }
$('toggle').onclick = () => {
  const hide = !$('code').hidden
  $('code').hidden = hide
  $('both').classList.toggle('editing', !hide)
  $('toggle').textContent = hide ? 'Show code' : 'Hide code'
  draw()
}
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--top', `${e.target.offsetHeight}px`)).observe(document.querySelector('header'))

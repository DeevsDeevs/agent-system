import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const skill = fileURLToPath(new URL('../skills/explain/', import.meta.url))
const browser = process.env.CHROME_BIN
// Only opt in after the host has denied networking and supplied a sandboxed browser.
const offline = { skip: process.env.PREVIEW_OFFLINE !== '1' || !browser || !isAbsolute(browser) }
const run = (script, args, input) => spawnSync(process.execPath, [join(skill, script), ...args],
  { encoding: 'utf8', input, timeout: 25000 })

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'preview-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return [join(dir, 'private page.html'), join(dir, 'shots')]
}

function captures(dir) {
  assert.deepEqual(readdirSync(dir).sort(), ['1280.png', '390.png', 'print.pdf'])
  if (process.platform !== 'win32') assert.equal(statSync(dir).mode & 0o077, 0)
  for (const [width, height] of [[390, 1800], [1280, 1200]]) {
    const png = readFileSync(join(dir, width + '.png'))
    assert.equal(png.readUInt32BE(16), width)
    assert.equal(png.readUInt32BE(20), height)
  }
  assert.equal(readFileSync(join(dir, 'print.pdf')).toString('ascii', 0, 5), '%PDF-')
}

test('rejects missing or relative browsers, wrong input and existing output before launch', t => {
  const [page, out] = fixture(t)
  writeFileSync(page, '<!doctype html><p>private</p>')
  const script = join(skill, 'preview.mjs')
  for (const [args, reason] of [
    [['', page, out], /no browser/],
    [['relative', page, out], /absolute path/],
    [[script, script, out], /local .html/],
    [[script, page, skill], /folder exists/],
    [[script, page, out, 'extra'], /expected exactly/]
  ]) {
    const r = run('preview.mjs', args)
    assert.equal(r.status, 1)
    assert.match(r.stderr, reason)
    assert.ok(!r.stderr.includes(page))
  }
})

test('one-command review keeps both PNGs and print without flagging stacked phone headers', offline, t => {
  const [page, out] = fixture(t)
  const r = run('visual.mjs', [page, out], readFileSync(join(skill, 'example-review.json')))
  assert.equal(r.status, 0, r.stderr + r.stdout)
  for (const w of [390, 1280]) assert.ok(r.stdout.includes(w + 'px layout: no overflow'))
  assert.match(r.stdout, /Open the final/)
  captures(out)
})

const example = name => JSON.parse(readFileSync(join(skill, name), 'utf8'))
const comparison = () => ({ ...example('example-review.json'), amounts: example('example-full.json').amounts })

test('a measured review keeps the normal chart scale, legend order and source requirements', t => {
  const [page] = fixture(t)
  const spec = comparison()
  const r = run('visual.mjs', [page], JSON.stringify(spec))
  assert.equal(r.status, 0, r.stderr)
  const html = readFileSync(page, 'utf8')
  assert.match(html, /<figure class="measure" data-review role="img"/)
  assert.ok(html.indexOf('<figure') < html.indexOf('<ol class="flow'))
  assert.match(html, /class="lost" style="flex:60\.8696"/)
  const key = html.match(/<figcaption[^>]*>(.*?)<\/figcaption>/)[1]
  assert.ok(key.includes('sent twice') && key.indexOf('sent twice') < key.indexOf('kept by the server'))
  assert.ok(html.includes('id="s1"'))
})

test('review charts still require meaningful data, state and sources and exclude critique', t => {
  const spec = comparison()
  const { amounts } = spec
  for (const [change, path] of [
    [{ amounts: { ...amounts, total: 25 } }, 'parts: they add up'],
    [{ amounts: { ...amounts, alt: '' } }, 'amounts.alt'],
    [{ amounts: { ...amounts, key: {} } }, 'amounts.key'],
    [{ state: undefined }, 'spec.state'],
    [{ sources: undefined }, 'spec.sources'],
    [{ limits: {} }, 'spec.limits'],
    [{ folds: [{}] }, 'spec.folds']
  ]) {
    const [page] = fixture(t)
    const r = run('visual.mjs', [page], JSON.stringify({ ...spec, ...change }))
    assert.equal(r.status, 2)
    assert.ok(r.stderr.includes(path), r.stderr)
    assert.equal(existsSync(page), false)
  }
})

test('a review comparison fits on a phone with a marker at either end of the axis', offline, t => {
  const spec = comparison()
  for (const at of [0, spec.amounts.total]) {
    const [page, out] = fixture(t)
    spec.amounts.mark = { at, label: 'Boundary of the sample' }
    const r = run('visual.mjs', [page, out], JSON.stringify(spec))
    assert.equal(r.status, 0, r.stderr + r.stdout)
    for (const width of [390, 1280]) assert.ok(r.stdout.includes(width + 'px layout: no overflow'))
    captures(out)
  }
})

test('detects viewport-specific damage and clipped folded content without changing the original', offline, t => {
  const [page, out] = fixture(t)
  const html = `<!doctype html><style>
    @media (width:390px){p{width:500px}}
    @media (width:1280px){b{position:absolute;left:-30px}}
    </style><p>private-label</p><b>heading</b>
    <details><summary>Sources</summary>
    <div style="width:12px;height:4px;overflow:hidden">LongUnbrokenSource</div></details>`
  writeFileSync(page, html, { mode: 0o600 })
  const r = run('preview.mjs', [browser, page, out])
  assert.equal(r.status, 1, r.stderr + r.stdout)
  assert.match(r.stdout, /390px: page overflow/)
  assert.match(r.stdout, /390px: offscreen right/)
  assert.match(r.stdout, /1280px: offscreen left by 30px/)
  assert.doesNotMatch(r.stdout, /1280px: page overflow|390px: offscreen left/)
  for (const w of [390, 1280]) for (const axis of ['width', 'height'])
    assert.ok(r.stdout.includes(w + 'px: clipped ' + axis))
  assert.doesNotMatch(r.stdout + r.stderr, /LongUnbrokenSource|private-label|private page/)
  assert.equal(readFileSync(page, 'utf8'), html)
  captures(out)
})

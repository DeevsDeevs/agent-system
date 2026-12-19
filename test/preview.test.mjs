import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync,
  readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const skill = fileURLToPath(new URL('../skills/explain/', import.meta.url))
const browser = process.env.CHROME_BIN
// Only opt in after the host has denied networking and supplied a sandboxed browser.
const offline = { skip: process.env.PREVIEW_OFFLINE !== '1' || !browser || !isAbsolute(browser) }
const run = (script, args, input, options = {}) => spawnSync(process.execPath, [join(skill, script), ...args],
  { encoding: 'utf8', input, timeout: 25000, ...options })
const runVerify = (args, options = {}) => run('preview.mjs', ['--verify', ...args], undefined,
  { env: { PATH: process.env.PATH }, ...options })
const sha256 = (data) => createHash('sha256').update(data).digest('hex')

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'preview-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return [join(dir, 'private page.html'), join(dir, 'shots'), dir]
}

function fakePng(width, height) {
  const buf = Buffer.alloc(32)
  Buffer.from('89504e470d0a1a0a', 'hex').copy(buf, 0)
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

function fakePdf() {
  return Buffer.from('%PDF-1.4\n% minimal synthetic test fixture\n%%EOF\n', 'ascii')
}

function makeFakeBrowser(dir, actionCode = '') {
  const stub = join(dir, 'fake-browser.mjs')
  const source = `#!/usr/bin/env node
import { appendFileSync, readFileSync, statSync, writeFileSync, unlinkSync, symlinkSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const args = process.argv.slice(2)
const urlArg = args[args.length - 1]
const target = fileURLToPath(urlArg)
const screenArg = args.find(a => a.startsWith('--screenshot='))
const pdfArg = args.find(a => a.startsWith('--print-to-pdf='))
const winArg = args.find(a => a.startsWith('--window-size='))
if (screenArg) {
  const [w, h] = winArg.slice('--window-size='.length).split(',').map(Number)
  const buf = Buffer.alloc(32)
  Buffer.from('89504e470d0a1a0a', 'hex').copy(buf, 0)
  buf.writeUInt32BE(w, 16)
  buf.writeUInt32BE(h, 20)
  writeFileSync(screenArg.slice('--screenshot='.length), buf)
} else if (pdfArg) {
  writeFileSync(pdfArg.slice('--print-to-pdf='.length), '%PDF-1.4\\n% test\\n%%EOF\\n')
} else if (args.includes('--dump-dom')) {
  process.stdout.write('<html><body>390|1800|0;1280|1200|0</body></html>')
}
${actionCode}
`
  writeFileSync(stub, source, { mode: 0o700 })
  chmodSync(stub, 0o700)
  return stub
}

function assertNoLeak(text, secrets) {
  for (const secret of secrets) assert.ok(!text.includes(secret), 'unexpected leak of secret in output')
}

function captures(dir, { manifest = true, page, secrets = [] } = {}) {
  const expected = manifest
    ? ['1280.png', '390.png', 'preview.json', 'print.pdf']
    : ['1280.png', '390.png', 'print.pdf']
  assert.deepEqual(readdirSync(dir).sort(), expected)
  if (process.platform !== 'win32') assert.equal(statSync(dir).mode & 0o077, 0)
  for (const [width, height] of [[390, 1800], [1280, 1200]]) {
    const png = readFileSync(join(dir, width + '.png'))
    assert.equal(png.readUInt32BE(16), width)
    assert.equal(png.readUInt32BE(20), height)
  }
  assert.equal(readFileSync(join(dir, 'print.pdf')).toString('ascii', 0, 5), '%PDF-')
  if (manifest) {
    const manifestPath = join(dir, 'preview.json')
    if (process.platform !== 'win32') assert.equal(statSync(manifestPath).mode & 0o077, 0)
    const raw = readFileSync(manifestPath, 'utf8')
    const parsed = JSON.parse(raw)
    assert.equal(parsed.version, 1)
    assert.equal(parsed.kind, 'offline-preview')
    assert.equal(parsed.geometry, 'ok')
    assertNoLeak(raw, [dir, basename(dir), ...(page ? [page, basename(page)] : []), ...(browser ? [browser] : []), ...secrets])
    if (page) {
      const htmlBytes = readFileSync(page)
      assert.deepEqual(parsed.html, { sha256: sha256(htmlBytes), bytes: htmlBytes.length })
      for (const [width, height] of [[390, 1800], [1280, 1200]]) {
        const png = readFileSync(join(dir, width + '.png'))
        assert.deepEqual(parsed.captures[width + '.png'], { sha256: sha256(png), bytes: png.length, width, height })
      }
      const pdf = readFileSync(join(dir, 'print.pdf'))
      assert.deepEqual(parsed.captures['print.pdf'], { sha256: sha256(pdf), bytes: pdf.length })
    }
  }
}

test('rejects missing or relative browsers, wrong input, symlink input and existing output before launch', t => {
  const [page, out, dir] = fixture(t)
  writeFileSync(page, '<!doctype html><p>private</p>')
  const linkPage = join(dir, 'linked.html')
  symlinkSync(page, linkPage)
  const script = join(skill, 'preview.mjs')
  for (const [args, reason] of [
    [['', page, out], /no browser/],
    [['relative', page, out], /absolute path/],
    [[script, script, out], /local .html/],
    [[script, linkPage, out], /symlink/],
    [[script, join(dir, 'missing.html'), out], /page not found/],
    [[script, page, skill], /folder exists/],
    [[script, page, out, 'extra'], /expected exactly/]
  ]) {
    const r = run('preview.mjs', args)
    assert.equal(r.status, 1)
    assert.match(r.stderr, reason)
    assertNoLeak(r.stdout + r.stderr, [page, linkPage, out, dir])
  }
  assert.equal(existsSync(out), false)
})

test('one-command review keeps both PNGs, print and manifest without flagging stacked phone headers', offline, t => {
  const [page, out, dir] = fixture(t)
  const r = run('visual.mjs', [page, out], readFileSync(join(skill, 'example-review.json')))
  assert.equal(r.status, 0, r.stderr + r.stdout)
  for (const w of [390, 1280]) assert.ok(r.stdout.includes(w + 'px layout: no overflow'))
  assert.match(r.stdout, /preview\.json \d+ bytes/)
  assert.match(r.stdout, /Open the final/)
  captures(out, { manifest: true, page })
  const v = runVerify([basename(page), basename(out)], { cwd: dir })
  assert.equal(v.status, 0, v.stderr + v.stdout)
  assert.match(v.stdout, /Verified offline preview proof/)
  assert.match(v.stdout, /no human review or external assets checked/i)
  assertNoLeak(v.stdout + v.stderr, [page, out, dir, basename(page)])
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
    captures(out, { manifest: true, page })
    const v = runVerify([page, out])
    assert.equal(v.status, 0, v.stderr + v.stdout)
  }
})

test('direct offline preview ties a fictional self-contained HTML page to its manifest and verifies without a browser', offline, t => {
  const [page, out, dir] = fixture(t)
  const html = `<!doctype html><meta charset="utf-8"><title>Fictional Widget Note</title>
    <style>body{margin:0;padding:16px;font:14px/1.4 sans-serif;max-width:340px}</style>
    <main><h1>Widget batch 42</h1><p>Secret-fictional-token-77</p>
    <details><summary>Notes</summary><p>All local and self-contained.</p></details></main>`
  writeFileSync(page, html, { mode: 0o600 })
  const r = run('preview.mjs', [browser, page, out])
  assert.equal(r.status, 0, r.stderr + r.stdout)
  assertNoLeak(r.stdout + r.stderr, [page, out, dir, 'Secret-fictional-token-77', 'Fictional Widget Note'])
  captures(out, { manifest: true, page, secrets: ['Secret-fictional-token-77', 'Fictional Widget Note'] })

  const v = runVerify([page, out])
  assert.equal(v.status, 0, v.stderr + v.stdout)
  assertNoLeak(v.stdout + v.stderr, [page, out, dir, 'Secret-fictional-token-77'])

  // Editing a single byte after preview must fail --verify.
  writeFileSync(page, html.replace('42', '43'), { mode: 0o600 })
  const vChanged = runVerify([page, out])
  assert.equal(vChanged.status, 1)
  assert.match(vChanged.stderr, /HTML does not match/)
  assertNoLeak(vChanged.stdout + vChanged.stderr, [page, out, dir, 'Secret-fictional-token-77'])
})

test('detects viewport-specific damage and clipped folded content without changing the original or writing a manifest', offline, t => {
  const [page, out, dir] = fixture(t)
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
  captures(out, { manifest: false })

  const v = runVerify([page, out])
  assert.equal(v.status, 1)
  assert.match(v.stderr, /manifest not found/)
  assertNoLeak(v.stdout + v.stderr, [page, out, dir, 'private-label'])
})

test('renders from one read-only private snapshot, cleans up and rejects source changes during capture', t => {
  const [page, out, dir] = fixture(t)
  const html = '<!doctype html><p>snapshot-secret-value</p>'
  writeFileSync(page, html, { mode: 0o600 })
  const logFile = join(dir, 'seen.log')
  const stub = makeFakeBrowser(dir, `
    appendFileSync(${JSON.stringify(logFile)}, target + '|' + (statSync(target).mode & 0o777).toString(8) + '\\n')
  `)
  const ok = run('preview.mjs', [stub, page, out])
  assert.equal(ok.status, 0, ok.stderr + ok.stdout)
  captures(out, { manifest: true, page, secrets: ['snapshot-secret-value'] })
  const seen = readFileSync(logFile, 'utf8').trim().split('\n').map(line => line.split('|'))
  assert.equal(seen.length, 4)
  const snapshotTargets = seen.filter(([file]) => file.endsWith('/page.html'))
  assert.equal(snapshotTargets.length, 3)
  assert.equal(new Set(snapshotTargets.map(([file]) => file)).size, 1)
  assert.notEqual(snapshotTargets[0][0], page)
  if (process.platform !== 'win32') assert.equal(snapshotTargets[0][1], '400')
  assert.equal(runVerify([page, out]).status, 0)

  // Mutating the source HTML mid-render fails before writing a manifest and still cleans up.
  const outMutated = join(dir, 'shots-mutated')
  const mutateStub = makeFakeBrowser(dir, `
    if (pdfArg) writeFileSync(${JSON.stringify(page)}, '<!doctype html><p>changed</p>')
  `)
  const mutated = run('preview.mjs', [mutateStub, page, outMutated])
  assert.equal(mutated.status, 1)
  assert.match(mutated.stderr, /changed during preview/)
  assertNoLeak(mutated.stdout + mutated.stderr, [page, outMutated, dir, 'snapshot-secret-value'])
  assert.equal(existsSync(join(outMutated, 'preview.json')), false)
  assert.equal(readdirSync(outMutated).some(n => n.startsWith('.profile-') || n.startsWith('.snapshot-')), false)

  // Replacing the source HTML with a symlink to identical bytes mid-render also fails.
  writeFileSync(page, html, { mode: 0o600 })
  const copyHtml = join(dir, 'copy.html')
  writeFileSync(copyHtml, html, { mode: 0o600 })
  const outSymlinked = join(dir, 'shots-symlinked')
  const symlinkStub = makeFakeBrowser(dir, `
    if (pdfArg) { unlinkSync(${JSON.stringify(page)}); symlinkSync(${JSON.stringify(copyHtml)}, ${JSON.stringify(page)}) }
  `)
  const swapped = run('preview.mjs', [symlinkStub, page, outSymlinked])
  assert.equal(swapped.status, 1)
  assert.match(swapped.stderr, /symlink/)
  assert.equal(existsSync(join(outSymlinked, 'preview.json')), false)
  assert.equal(readdirSync(outSymlinked).some(n => n.startsWith('.profile-') || n.startsWith('.snapshot-')), false)

  // Deleting the source HTML mid-render also fails before writing a manifest and cleans up.
  unlinkSync(page)
  writeFileSync(page, html, { mode: 0o600 })
  const outDeleted = join(dir, 'shots-deleted')
  const deleteStub = makeFakeBrowser(dir, `
    if (pdfArg) unlinkSync(${JSON.stringify(page)})
  `)
  const deleted = run('preview.mjs', [deleteStub, page, outDeleted])
  assert.equal(deleted.status, 1)
  assert.match(deleted.stderr, /page not found/)
  assert.equal(existsSync(join(outDeleted, 'preview.json')), false)
  assert.equal(readdirSync(outDeleted).some(n => n.startsWith('.profile-') || n.startsWith('.snapshot-')), false)
})

test('--verify rejects changed or missing files, symlinks, failed geometry and invalid or partial proof', t => {
  function validBundle(name) {
    const base = mkdtempSync(join(tmpdir(), 'preview-verify-' + name + '-'))
    t.after(() => rmSync(base, { recursive: true, force: true }))
    const page = join(base, 'secret-page.html')
    const out = join(base, 'shots')
    const html = '<!doctype html><p>secret-verify-body</p>'
    writeFileSync(page, html, { mode: 0o600 })
    mkdirSync(out, { mode: 0o700 })
    const p390 = fakePng(390, 1800)
    const p1280 = fakePng(1280, 1200)
    const pdf = fakePdf()
    writeFileSync(join(out, '390.png'), p390)
    writeFileSync(join(out, '1280.png'), p1280)
    writeFileSync(join(out, 'print.pdf'), pdf)
    const manifest = {
      version: 1,
      kind: 'offline-preview',
      geometry: 'ok',
      html: { sha256: sha256(Buffer.from(html)), bytes: Buffer.byteLength(html) },
      captures: {
        '390.png': { sha256: sha256(p390), bytes: p390.length, width: 390, height: 1800 },
        '1280.png': { sha256: sha256(p1280), bytes: p1280.length, width: 1280, height: 1200 },
        'print.pdf': { sha256: sha256(pdf), bytes: pdf.length }
      }
    }
    writeFileSync(join(out, 'preview.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 })
    return { base, page, out, manifest }
  }

  // Baseline passes with no browser env.
  {
    const { page, out } = validBundle('ok')
    const r = runVerify([page, out])
    assert.equal(r.status, 0, r.stderr + r.stdout)
  }

  // Bad argument counts.
  for (const args of [[], ['only.html'], ['a.html', 'b', 'c']]) {
    const r = runVerify(args)
    assert.equal(r.status, 1)
    assert.match(r.stderr, /expected exactly/)
  }

  // Missing or wrong-type inputs / outputs.
  {
    const { base, page, out } = validBundle('non-html')
    const txt = join(base, 'not-html.txt')
    writeFileSync(txt, readFileSync(page))
    const r = runVerify([txt, out])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /local \.html/)
    assertNoLeak(r.stdout + r.stderr, [base, txt, out])
  }
  {
    const { base, page } = validBundle('file-not-dir')
    const r = runVerify([page, page])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /must be a directory/)
    assertNoLeak(r.stdout + r.stderr, [base, page])
  }
  {
    const { base, page, out } = validBundle('missing-page')
    unlinkSync(page)
    const r = runVerify([page, out])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /page not found/)
    assertNoLeak(r.stdout + r.stderr, [base, page, out])
  }
  {
    const { base, page, out } = validBundle('missing-dir')
    rmSync(out, { recursive: true, force: true })
    const r = runVerify([page, out])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /preview folder not found/)
    assertNoLeak(r.stdout + r.stderr, [base, page, out])
  }
  for (const missing of ['preview.json', '390.png', '1280.png', 'print.pdf']) {
    const { base, page, out } = validBundle('missing-' + missing)
    unlinkSync(join(out, missing))
    const r = runVerify([page, out])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /not found/)
    assertNoLeak(r.stdout + r.stderr, [base, page, out])
  }

  // Changed HTML and changed captures.
  {
    const { base, page, out } = validBundle('changed-html')
    writeFileSync(page, '<!doctype html><p>secret-verify-BODY</p>')
    const r = runVerify([page, out])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /HTML does not match/)
    assertNoLeak(r.stdout + r.stderr, [base, page, out, 'secret-verify-BODY'])
  }
  for (const target of ['390.png', '1280.png', 'print.pdf']) {
    const { base, page, out } = validBundle('changed-' + target)
    const file = join(out, target)
    const data = readFileSync(file)
    data[data.length - 1] ^= 0xff
    writeFileSync(file, data)
    const r = runVerify([page, out])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /does not match|unexpected format/)
    assertNoLeak(r.stdout + r.stderr, [base, page, out])
  }

  // Symlink inputs, folder (including trailing slash) and every output file.
  {
    const { base, page, out } = validBundle('symlink-html')
    const link = join(base, 'link.html')
    symlinkSync(page, link)
    const r = runVerify([link, out])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /symlink/)
    assertNoLeak(r.stdout + r.stderr, [base, page, link, out])
  }
  {
    const { base, page, out } = validBundle('symlink-dir')
    const linkDir = join(base, 'shots-link')
    symlinkSync(out, linkDir)
    for (const arg of [linkDir, linkDir + '/']) {
      const r = runVerify([page, arg])
      assert.equal(r.status, 1)
      assert.match(r.stderr, /symlink/)
      assertNoLeak(r.stdout + r.stderr, [base, page, linkDir, out])
    }
  }
  for (const target of ['preview.json', '390.png', '1280.png', 'print.pdf']) {
    const { base, page, out } = validBundle('symlink-' + target)
    const external = join(base, 'copy-' + target)
    renameSync(join(out, target), external)
    symlinkSync(external, join(out, target))
    const r = runVerify([page, out])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /symlink/)
    assertNoLeak(r.stdout + r.stderr, [base, page, out, external])
  }

  // Failed geometry in manifest, invalid JSON, partial/extra keys, forged non-PNG/non-PDF, leftover temp dirs.
  {
    const { base, page, out, manifest } = validBundle('failed-geometry')
    manifest.geometry = 'failed'
    writeFileSync(join(out, 'preview.json'), JSON.stringify(manifest))
    const r = runVerify([page, out])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /geometry/)
    assertNoLeak(r.stdout + r.stderr, [base, page, out])
  }
  for (const [label, mutate] of [
    ['corrupt-json', (out) => writeFileSync(join(out, 'preview.json'), '{not-json secret-payload')],
    ['partial-captures', (out, m) => { delete m.captures['print.pdf']; writeFileSync(join(out, 'preview.json'), JSON.stringify(m)) }],
    ['extra-key', (out, m) => { m.extra = true; writeFileSync(join(out, 'preview.json'), JSON.stringify(m)) }],
    ['bad-version', (out, m) => { m.version = 2; writeFileSync(join(out, 'preview.json'), JSON.stringify(m)) }],
    ['bad-sha', (out, m) => { m.html.sha256 = m.html.sha256.toUpperCase(); writeFileSync(join(out, 'preview.json'), JSON.stringify(m)) }],
    ['wrong-dims', (out, m) => { m.captures['390.png'].width = 400; writeFileSync(join(out, 'preview.json'), JSON.stringify(m)) }],
    ['forged-non-png', (out, m) => {
      const bogus = Buffer.from('not a png at all, even with matching hash')
      writeFileSync(join(out, '390.png'), bogus)
      m.captures['390.png'] = { sha256: sha256(bogus), bytes: bogus.length, width: 390, height: 1800 }
      writeFileSync(join(out, 'preview.json'), JSON.stringify(m))
    }],
    ['forged-non-pdf', (out, m) => {
      const bogus = Buffer.from('not a pdf at all, even with matching hash')
      writeFileSync(join(out, 'print.pdf'), bogus)
      m.captures['print.pdf'] = { sha256: sha256(bogus), bytes: bogus.length }
      writeFileSync(join(out, 'preview.json'), JSON.stringify(m))
    }],
    ['leftover-profile', (out) => mkdirSync(join(out, '.profile-leftover'))],
    ['leftover-snapshot', (out) => mkdirSync(join(out, '.snapshot-leftover'))]
  ]) {
    const { base, page, out, manifest } = validBundle(label)
    mutate(out, manifest)
    const r = runVerify([page, out])
    assert.equal(r.status, 1, label)
    assertNoLeak(r.stdout + r.stderr, [base, page, out, 'secret-payload'])
  }
})

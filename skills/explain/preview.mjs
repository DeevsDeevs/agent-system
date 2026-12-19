#!/usr/bin/env node
// node /abs/skills/explain/preview.mjs "$CHROME_BIN" /private/dir/page.html /private/dir/new-folder
// node /abs/skills/explain/preview.mjs --verify /private/dir/page.html /private/dir/preview-folder
// Writes 390.png, 1280.png, print.pdf and, on passing geometry, preview.json (private no-path
// SHA-256 manifest) of a local self-contained page you wrote and reviewed yourself; never of
// supplied HTML. Run it only where the host denies the network. Each capture gets a fresh profile
// and the browser's own sandbox stays on. Captures are a fixed height, so a taller page is cut off,
// and one still frame proves nothing about motion or interaction. A failed run can leave a partial
// folder: use a new folder name each time. Suspect geometry exits 1 but keeps all captures without
// writing a manifest. --verify checks the HTML and captures against preview.json without a browser;
// it proves exact bytes and automated geometry only, not human review or external assets.
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { isDeepStrictEqual, promisify } from 'node:util'
import {
  chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync,
  mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync
} from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Messages name the step or an error code, never a path or the browser's own output.
process.on('uncaughtException', (error) => {
  console.error('preview.mjs: ' + (error.code ? 'filesystem error ' + error.code + ' in ' + error.syscall : error.message))
  process.exit(1)
})

const MANIFEST = 'preview.json'
const NOFOLLOW = constants.O_NOFOLLOW ?? 0
const sizes = [[390, 1800], [1280, 1200]]
const artifacts = [...sizes.map(([w, h]) => [w + '.png', w, h]), ['print.pdf', 0, 0]]
const sha256 = (data) => createHash('sha256').update(data).digest('hex')
const real = (what, path) => { try { return realpathSync(path) } catch { throw Error(what + ' not found') } }

function fileInfo(what, path) {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info) throw Error(what + ' not found')
  if (info.isSymbolicLink()) throw Error(what + ' must not be a symlink')
  return info
}

function readRegularFile(what, path, limit = Infinity) {
  const info = fileInfo(what, path)
  if (!info.isFile() || info.size > limit) throw Error('invalid ' + what)
  const fd = openSync(path, constants.O_RDONLY | NOFOLLOW | (constants.O_NONBLOCK ?? 0))
  try {
    const actual = fstatSync(fd)
    if (!actual.isFile() || actual.size > limit) throw Error('invalid ' + what)
    return readFileSync(fd)
  } finally {
    closeSync(fd)
  }
}

function readPageFile(input) {
  if (!input || !/\.html$/i.test(input)) throw Error('the page must be a local .html file')
  return readRegularFile('page', resolve(input))
}

function validArtifact(data, width, height) {
  return width
    ? data.length >= 24 && data.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
      data.readUInt32BE(16) === width && data.readUInt32BE(20) === height
    : data.length >= 10 && data.toString('ascii', 0, 5) === '%PDF-' && data.subarray(-32).includes('%%EOF')
}

// Derive the entire expected record locally. Never accept names or paths from a manifest.
function fingerprint(bytes) {
  return { sha256: sha256(bytes), bytes: bytes.length }
}

function captureRecord(out, name, width, height) {
  const data = readRegularFile(name, join(out, name))
  if (!validArtifact(data, width, height)) throw Error('unexpected format or size: ' + name)
  return width ? { ...fingerprint(data), width, height } : fingerprint(data)
}

function previewRecord(source, captures) {
  return { version: 1, kind: 'offline-preview', geometry: 'ok', html: fingerprint(source), captures }
}

function verify(input, destination) {
  if (!destination) throw Error('expected exactly: --verify, HTML file, preview folder')
  const source = readPageFile(input)
  const out = resolve(destination)
  if (!fileInfo('preview folder', out).isDirectory()) throw Error('preview folder must be a directory')
  if (readdirSync(out).some(name => name.startsWith('.profile-') || name.startsWith('.snapshot-')))
    throw Error('incomplete preview folder: temporary profile or snapshot remains')
  const bytes = readRegularFile('preview manifest', join(out, MANIFEST), 64 * 1024)
  let manifest
  try { manifest = JSON.parse(bytes.toString('utf8')) } catch { throw Error('invalid preview manifest') }
  if (manifest?.geometry !== 'ok') throw Error('preview geometry check did not pass')
  if (!isDeepStrictEqual(manifest.html, fingerprint(source))) throw Error('HTML does not match the preview manifest')
  const captures = {}
  for (const [name, w, h] of artifacts) {
    captures[name] = captureRecord(out, name, w, h)
    if (!isDeepStrictEqual(captures[name], manifest.captures?.[name])) throw Error(name + ' does not match the preview manifest')
  }
  if (!isDeepStrictEqual(manifest, previewRecord(source, captures))) throw Error('invalid preview manifest')
  console.log('Verified offline preview proof. HTML, both PNGs and print.pdf match the manifest. Automated geometry only, no human review or external assets checked.')
}

// Runs inside Chromium on a disposable copy. Measure the full document, including
// source notes, without changing the page used by the PNG and PDF captures.
function measure(frame) {
  const { document, innerWidth, innerHeight } = frame
  const root = document.documentElement
  const issues = []
  function flag(kind, node, delta) {
    if (!(delta > 2)) return // allow borders and fractional pixels
    const tag = node.localName
    const index = [...document.getElementsByTagName(tag)].indexOf(node) + 1
    issues.push([kind, /^[a-z0-9]+$/.test(tag) ? tag : 'element', index, Math.ceil(delta), Math.round(node.getBoundingClientRect().top)])
  }
  function check() {
    flag('page overflow', root, root.scrollWidth - root.clientWidth)
    for (const node of document.querySelectorAll('body, body *')) {
      // The phone table deliberately hides the duplicated desktop column headings.
      if (node.closest('.stack thead')?.offsetWidth === 1) continue
      if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
      const box = node.getBoundingClientRect()
      const css = frame.getComputedStyle(node)
      flag('offscreen left', node, -box.left)
      flag('offscreen right', node, box.right - root.clientWidth)
      flag('above page', node, -box.top)
      if (css.position === 'fixed') flag('below screen', node, box.bottom - innerHeight)
      if (css.overflowX === 'hidden' || css.overflowX === 'clip')
        flag('clipped width', node, node.scrollWidth - node.clientWidth)
      if (css.overflowY === 'hidden' || css.overflowY === 'clip')
        flag('clipped height', node, node.scrollHeight - node.clientHeight)
      if (node.clientWidth && css.overflowX === 'visible' && !node.children.length && node.textContent.trim())
        flag('text overflow', node, node.scrollWidth - node.clientWidth)
    }
  }
  check()
  const folded = [...document.querySelectorAll('details:not([open])')]
  if (folded.length) {
    folded.forEach(d => d.open = true)
    check()
  }
  const lines = [...new Set(issues.map(row => row.join(',')))]
  return [innerWidth, innerHeight, lines.length, ...lines.slice(0, 8)].join('|')
}

function diagnostics(line, width, height) {
  // Never echo DOM text, attributes, browser output or local paths.
  const [w, h, count, ...rows] = line.split('|')
  if (+w !== width || +h !== height || !/^\d+$/.test(count) || rows.length !== Math.min(+count, 8) ||
      rows.some(row => !/^[a-z ]+,[a-z0-9]+,\d+,\d+,-?\d+$/.test(row)))
    throw Error(width + 'px: layout check unavailable or wrong viewport')
  if (!rows.length) return { ok: true, text: width + 'px layout: no overflow, clipping or offscreen boxes detected' }
  const details = rows.map(row => {
    const [kind, tag, index, px, y] = row.split(',')
    return width + 'px: ' + kind + ' by ' + px + 'px at <' + tag + '> #' + index + ' (y=' + y + ')'
  })
  process.exitCode = 1
  return { ok: false, text: width + 'px layout: ' + count + ' possible issues (first 8 max)\n' + details.join('\n') }
}

const run = promisify(execFile)

// --dump-dom can see a 500px minimum window before Chromium resizes for a
// 390px screenshot. Use two exact frame viewports in a separate private profile.
function layoutPage(home, snapshotFile, source) {
  const target = join(home, 'check.html')
  const base = '<base href="' + pathToFileURL(snapshotFile).href.replaceAll('&', '&amp;') + '">'
  const content = source.toString('utf8').replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  const frames = sizes.map(([w, h]) => '<iframe width="' + w + '" height="' + h + '" srcdoc="' + content + '"></iframe>')
  const probe = '<script>addEventListener("load", () => { document.body.textContent = Array.from(window.frames, ' +
    measure + ').join(";") })</script>'
  writeFileSync(target, '<!doctype html><meta charset="utf-8">' + base + frames.join('') + probe, { mode: 0o600, flag: 'wx' })
  return target
}

async function render(browser, input, destination) {
  if (!browser) throw Error('no browser path given: report the page as not checked')
  if (!isAbsolute(browser)) throw Error('the browser must be an absolute path set by the host')
  const chrome = real('browser', browser)
  const source = readPageFile(input)
  const out = resolve(destination)
  try { mkdirSync(out, { mode: 0o700 }) } catch (error) {
    throw Error(error.code === 'EEXIST' ? 'the output folder exists, choose a new name' : 'cannot create the output folder (' + error.code + ')')
  }

  const captures = {}
  let cleanupFailed = false
  let snapshotDir
  let results

  async function capture(name, mode, width, height, snapshotFile) {
    let home
    try {
      home = mkdtempSync(join(out, '.profile-'))
      const target = name === 'layout' ? layoutPage(home, snapshotFile, source) : snapshotFile
      const { stdout } = await run(chrome, [
        '--headless', '--user-data-dir=' + join(home, 'data'), '--no-first-run', '--no-default-browser-check',
        '--disable-extensions', '--disable-sync', '--disable-component-update', '--disable-background-networking',
        '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-breakpad', ...mode, pathToFileURL(target).href
      ], {
        // The browser aborts when its temp path is long, wherever the host's TMPDIR points. It runs in
        // its private profile folder, so '.' is both private and short.
        cwd: home, timeout: 15000, windowsHide: true, maxBuffer: 8 * 1024 * 1024,
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, LANG: process.env.LANG,
          HOME: home, XDG_RUNTIME_DIR: home, TMPDIR: '.', TEMP: '.', TMP: '.' }
      }).catch(error => {
        throw Error(name + ' failed: ' + (error.killed ? 'browser timeout' : error.signal || error.code || 'could not start the browser'))
      })
      if (name === 'layout') {
        const lines = /<body>([^<]+)<\/body>/.exec(stdout)?.[1].split(';')
        if (lines?.length !== sizes.length) throw Error('layout check unavailable')
        const checks = sizes.map(([w, h], i) => diagnostics(lines[i], w, h))
        return { ok: checks.every(c => c.ok), text: checks.map(c => c.text).join('\n') }
      }
      captures[name] = captureRecord(out, name, width, height)
      return { ok: true, text: name + ' ' + captures[name].bytes + ' bytes' }
    } finally {
      // A profile that cannot be removed is reported, not hidden.
      if (home) try { rmSync(home, { recursive: true, force: true, maxRetries: 3 }) } catch (error) {
        console.error('preview.mjs: a private profile folder could not be removed (' + error.code + ')')
        cleanupFailed = true
        process.exitCode = 1
      }
    }
  }

  try {
    snapshotDir = mkdtempSync(join(out, '.snapshot-'))
    const snapshotFile = join(snapshotDir, 'page.html')
    writeFileSync(snapshotFile, source, { mode: 0o400, flag: 'wx' })
    // Each capture owns its profile and renders the same immutable snapshot.
    // Wait for every cleanup even if a sibling fails.
    const screen = ['--hide-scrollbars', '--force-device-scale-factor=1']
    results = await Promise.allSettled([
      ...sizes.map(([w, h]) => capture(w + '.png', [
        ...screen, '--window-size=' + w + ',' + h, '--screenshot=' + join(out, w + '.png')
      ], w, h, snapshotFile)),
      capture('print.pdf', ['--no-pdf-header-footer', '--print-to-pdf=' + join(out, 'print.pdf')], 0, 0, snapshotFile),
      capture('layout', [...screen, '--dump-dom'], 0, 0, snapshotFile)
    ])
  } finally {
    if (snapshotDir) try {
      try { chmodSync(join(snapshotDir, 'page.html'), 0o600) } catch {}
      rmSync(snapshotDir, { recursive: true, force: true, maxRetries: 3 })
    } catch (error) {
      console.error('preview.mjs: a private snapshot folder could not be removed (' + error.code + ')')
      cleanupFailed = true
      process.exitCode = 1
    }
  }

  for (const result of results) if (result.status === 'fulfilled') console.log(result.value.text)
  const failed = results.find(result => result.status === 'rejected')
  if (failed) throw failed.reason

  const current = readPageFile(input)
  if (!source.equals(current)) throw Error('the page changed during preview; re-run into a new output folder')

  const geometryOk = results.every(result => result.value.ok)
  if (geometryOk && !cleanupFailed) {
    const manifest = JSON.stringify(previewRecord(source, captures), null, 2) + '\n'
    writeFileSync(join(out, MANIFEST), manifest, { mode: 0o600, flag: 'wx' })
    console.log(MANIFEST + ' ' + Buffer.byteLength(manifest) + ' bytes')
  }
  console.log('Geometry only. Open the final 390.png, 1280.png and print.pdf before claiming those checks. Render and inspect again after edits. Report only what you inspected.')
}

const args = process.argv.slice(2)
if (args[0] === '--verify') {
  if (args.length !== 3) throw Error('expected exactly: --verify, HTML file, preview folder')
  verify(args[1], args[2])
} else {
  if (args.length !== 3) throw Error('expected exactly: browser path, HTML file, new output folder')
  await render(args[0], args[1], args[2])
}

import { init, methods, cards, meta } from './match.js'
import { trial, decode } from './trial.js'
import { startCamera } from './camera.js'
import { $, esc, byId, thumb, label, log, stats, historyRows, download, badge } from './report.js'

let current,
  camera,
  busy = true,
  tab = 'scan',
  editing,
  stopping = false,
  pickerRow
let samples = [],
  holdout = [],
  run = 0,
  streamToken = 0,
  sampleIndex = 0
const delay = () => new Promise((resolve) => setTimeout(resolve, 16))
const visible = (id, show) => ($(id).hidden = !show)
const video = document.querySelector('video')
const nav = [...document.querySelectorAll('nav button')]
function message(text = '') {
  $('notice').textContent = text
  visible('notice', !!text)
}
function refresh() {
  $('count').textContent = log.length
  if (tab === 'bench') stats()
  if (tab === 'history') historyRows()
  document.querySelectorAll('.export').forEach((b) => (b.disabled = !log.length))
}
function lock(value) {
  busy = value
  for (const key of [
    'camera',
    'upload',
    'adjust',
    'flip',
    'run',
    'demo',
    'clear',
    'cropped',
    'mode',
    'amount',
    'method',
    'snap',
  ])
    $(key).disabled = value
  $('run').disabled = value || !samples.length || !!camera
  $('demo').disabled = value || !samples.length || !!camera
  $('flip').disabled = value || !current?.art
  $('adjust').disabled = value || !current
  nav.forEach((b) => (b.disabled = value))
}
function change(name) {
  if (busy) return
  if (camera) stop()
  if (editing) edit(false)
  tab = name
  for (const b of nav) {
    visible(b.dataset.tab, b.dataset.tab === tab)
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
  }
  message()
  refresh()
  resize()
}
nav.forEach((b) => (b.onclick = () => change(b.dataset.tab)))
function resize() {
  const frame = $('frame'),
    stage = $('stage')
  const w = camera ? video.videoWidth : current?.source.width
  const h = camera ? video.videoHeight : current?.source.height
  if (!w || !h) return
  const scale = Math.min(stage.clientWidth / w, stage.clientHeight / h)
  frame.style.width = w * scale + 'px'
  frame.style.height = h * scale + 'px'
  outline(camera ? null : editing || current?.quad, w, h)
}
new ResizeObserver(resize).observe($('stage'))
video.onresize = resize
function outline(quad, w, h) {
  const svg = $('outline')
  svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h)
  const r = (10 * w) / Math.max($('frame').clientWidth, 1)
  svg.innerHTML = quad
    ? '<polygon points="' +
      quad.map((p) => p.join(',')).join(' ') +
      '" fill="none" stroke="#52f4d4" stroke-width="2.5" vector-effect="non-scaling-stroke"/>' +
      quad
        .map(
          ([x, y], i) =>
            '<circle data-i="' +
            i +
            '" fill="#63ffe4" stroke="#123740" stroke-width="1.4" vector-effect="non-scaling-stroke" r="' +
            (editing ? r : r * 0.42) +
            '" cx="' +
            x +
            '" cy="' +
            y +
            '"/>',
        )
        .join('')
    : ''
}
function printInfo(c) {
  return (
    '<div><strong>' +
    esc(c.name) +
    '</strong><small>Set ' +
    esc(c.set) +
    ' · #' +
    esc(c.number) +
    '</small></div>'
  )
}
function result(r) {
  if (r.error) return '<div class="warn">' + esc(r.method) + ' unavailable. ' + esc(r.error) + '</div>'
  if (!r.top.length) return '<p>' + esc(r.method) + ': no matching features</p>'
  const [top, ...more] = r.top,
    c = byId.get(top.id)
  const score = (s) => s.toFixed(r.method === 'ORB' ? 1 : 3)
  return (
    '<details><summary class="result">' +
    thumb(c) +
    '<div>' +
    badge(r.method) +
    printInfo(c) +
    '</div>' +
    '<div class="end"><strong>' +
    score(top.score) +
    '</strong><small>' +
    r.ms.toFixed(1) +
    ' ms</small></div></summary>' +
    more
      .map(
        (h, i) =>
          '<div class="sub">#' +
          (i + 2) +
          thumb(byId.get(h.id)) +
          printInfo(byId.get(h.id)) +
          '<span class="end">' +
          score(h.score) +
          '</span></div>',
      )
      .join('') +
    '</details>'
  )
}
function showPicks() {
  const row = current.row
  visible('labels', !!row && !row.batch)
  if (!row || row.batch) return
  const ids = new Set(row.results.flatMap((r) => (r.top.length ? [r.top[0].id] : [])))
  $('picks').innerHTML =
    row.expected != null
      ? '<small class="good">Saved · ' + esc(label(row.expected)) + '</small>'
      : [...ids]
          .map((id) => '<button data-actual="' + id + '">✓ ' + esc(label(id)) + '</button>')
          .join('') + '<button data-actual="0">No card / unknown</button>'
}
function present() {
  const { source, art, results, ms, kind, crop } = current
  const photo = $('photo')
  photo.width = source.width
  photo.height = source.height
  photo.getContext('2d').drawImage(source, 0, 0)
  visible('photo', true)
  $('source').textContent = kind
  $('cropstate').textContent = art ? crop : 'No outline'
  $('time').textContent = Math.round(ms) + ' ms total'
  visible('extracted', !!art)
  if (art) {
    $('art').replaceChildren(art)
    const winners = results.filter((r) => r.top.length).map((r) => byId.get(r.top[0].id))
    const same = winners.length === methods.length && winners.every((c) => c.group === winners[0].group)
    $('consensus').textContent = same ? 'All three agree on artwork' : 'Check the candidates'
    $('summary').textContent = same
      ? cards.some((c) => c.id !== winners[0].id && c.group === winners[0].group)
        ? 'Multiple printings share this art. Verify the set.'
        : 'Compare the artwork crop with the card.'
      : 'The methods differ or a result is missing.'
    $('results').innerHTML = results.map(result).join('')
  } else {
    $('results').innerHTML =
      '<p class="warn">No card outline found. Adjust the corners or try a light, plain surface with all four edges visible.</p>'
  }
  showPicks()
  resize()
}
function record(t, kind, crop, expected, batch, enabled) {
  const row = {
    n: log.length + 1,
    kind,
    crop,
    expected,
    batch,
    enabled,
    date: meta.date,
    detected: t.detected,
    prep: t.prep,
    ms: t.ms,
    results: t.results,
    error: t.error,
  }
  log.push(row)
  return row
}
async function recognize(source, kind, opts = {}, expected = null, batch = '', demo = false) {
  const t = await trial(source, opts)
  const crop = opts.cropped ? 'Full frame' : opts.manual ? 'Adjusted' : 'Auto crop'
  const row = demo ? null : record(t, kind, crop, expected, batch, opts.enabled || methods)
  if (batch) return // A background benchmark must not replace the photo being edited.
  current = { ...t, row, kind, crop, opts, demo }
  if (tab === 'scan') present()
}
async function task(fn) {
  if (busy) return
  lock(true)
  message()
  visible('loading', true)
  $('loading').textContent = 'Matching artwork…'
  try {
    await fn()
  } catch (e) {
    message(e.message || String(e))
  } finally {
    visible('loading', false)
    lock(false)
    refresh()
  }
}
async function demo() {
  const id = sampleIndex
    ? samples[(sampleIndex * 13) % samples.length]
    : samples.includes(2741)
      ? 2741
      : samples[0]
  sampleIndex++
  await recognize(await decode('samples/' + id + '/tilt.jpg'), 'Sample card', {}, id, '', true)
}
$('demo').onclick = () => task(demo)
function edit(on) {
  const { source, quad } = current
  const w = source.width,
    h = source.height
  editing = on
    ? quad?.map((p) => p.slice()) || [
        [w * 0.1, h * 0.1],
        [w * 0.9, h * 0.1],
        [w * 0.9, h * 0.9],
        [w * 0.1, h * 0.9],
      ]
    : null
  $('outline').classList.toggle('edit', on)
  visible('editor', on)
  visible('tools', !on)
  visible('inputs', !on)
  $('demo').disabled = on || !samples.length
  resize()
}
let moving
$('outline').onpointerdown = (e) => {
  if (!editing) return
  const { x, y, width, height } = $('outline').getBoundingClientRect()
  const d = editing.map(([a, b]) =>
    Math.hypot(
      e.clientX - x - (a * width) / current.source.width,
      e.clientY - y - (b * height) / current.source.height,
    ),
  )
  moving = d.indexOf(Math.min(...d))
  $('outline').setPointerCapture(e.pointerId)
}
$('outline').onpointermove = (e) => {
  if (!editing || moving == null) return
  const { x, y, width, height } = $('outline').getBoundingClientRect()
  const clamp = (v) => Math.min(1, Math.max(0, v))
  editing[moving] = [
    clamp((e.clientX - x) / width) * (current.source.width - 1),
    clamp((e.clientY - y) / height) * (current.source.height - 1),
  ]
  resize()
}
$('outline').onlostpointercapture = () => (moving = null)
$('adjust').onclick = () => edit(true)
$('cancel').onclick = () => {
  edit(false)
  message()
}
function retry(opts) {
  return task(() =>
    recognize(
      current.source,
      current.demo ? 'Sample card' : 'Retry',
      opts,
      current.row?.expected,
      '',
      current.demo,
    ),
  )
}
$('apply').onclick = () => {
  const corners = editing
  if (
    !corners.every(([x, y], i) => {
      const [a, b] = corners[(i + 1) % 4],
        [c, d] = corners[(i + 2) % 4]
      return (a - x) * (d - y) - (b - y) * (c - x) > 64
    })
  )
    return message('Place the corners in clockwise order without crossing.')
  edit(false)
  $('cropped').checked = false
  retry({ corners, manual: true, flip: current.opts.flip })
}
$('flip').onclick = () => retry({ ...current.opts, flip: !current.opts.flip })
$('cropped').onchange = () => {
  if (current && !current.demo) retry({ cropped: $('cropped').checked, flip: current.opts.flip })
}
function stop() {
  streamToken++
  camera?.stop()
  camera = null
  video.hidden = true
  visible('results', true)
  if (!current) {
    $('source').textContent = 'Ready to scan'
    $('cropstate').textContent = 'Waiting for card'
  }
  visible('live', false)
  visible('autoTools', false)
  visible('inputs', true)
  visible('tools', true)
  if (current) present()
  else $('time').textContent = ''
  lock(false)
}
$('camera').onclick = async () => {
  if (busy) return
  $('cropped').checked = false
  const token = ++streamToken
  lock(true)
  message()
  visible('photo', false)
  $('outline').innerHTML = ''
  video.hidden = false
  visible('inputs', false)
  visible('tools', false)
  visible('live', true)
  visible('autoTools', true)
  visible('results', false)
  visible('extracted', false)
  visible('labels', false)
  $('time').textContent = 'Waiting for capture'
  $('source').textContent = 'Live camera'
  $('cropstate').textContent = 'Starting…'
  const fail = (e) => {
    if (token === streamToken) {
      stop()
      message('Camera unavailable. ' + e.message + ' Check site permissions or upload a photo.')
    }
  }
  try {
    const active = await startCamera(video, {
      onFrame(quad, w, h) {
        if (token !== streamToken) return
        outline(quad, w, h)
        $('cropstate').textContent = quad ? 'Card in frame' : 'Find all four edges'
      },
      async onCapture(photo, quad) {
        if (token !== streamToken || busy) return
        stop()
        await task(() => recognize(photo, 'Camera', { corners: quad }))
      },
      onError: fail,
    })
    if (token !== streamToken || document.hidden) {
      active.stop()
      if (token === streamToken) stop()
      return
    }
    camera = active
    $('auto').onchange = () => camera?.setAuto($('auto').checked)
    $('auto').onchange()
    resize()
    lock(false)
  } catch (e) {
    fail(e)
  }
}
$('snap').onclick = () => camera?.capture()
$('stop').onclick = stop
window.addEventListener('pagehide', () => {
  if (camera) stop()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden && camera) stop()
})

async function batch(items, title, enabled = methods) {
  stopping = false
  visible('progress', items.length > 1)
  $('meter').max = items.length
  $('meter').value = 0
  $('abort').disabled = false
  try {
    for (const [i, item] of items.entries()) {
      if (stopping) break
      $('step').textContent = 'Trial ' + (i + 1) + ' of ' + items.length + ' · ' + item.kind
      await delay()
      if (stopping) break
      let canvas
      try {
        canvas = await decode(item.file)
      } catch (e) {
        record(
          { detected: false, results: [], error: 'Unable to decode image' },
          item.kind,
          'Failed',
          item.id,
          title,
          enabled,
        )
        message('One or more images could not be opened. Please try a JPEG or PNG.')
        continue
      }
      await recognize(canvas, item.kind, { cropped: item.cropped, enabled }, item.id, title)
      $('meter').value = i + 1
      $('count').textContent = log.length
      if (tab === 'bench' && (i + 1) % 5 === 0) stats()
    }
  } finally {
    visible('progress', false)
  }
}
$('upload').onclick = () => $('files').click()
$('files').onchange = () => {
  const files = Array.from($('files').files)
  $('files').value = ''
  if (files.length)
    task(() =>
      batch(
        files.map((file, i) => ({
          kind: files.length > 1 ? 'Photo ' + (i + 1) + '/' + files.length : 'Photo',
          file,
          cropped: $('cropped').checked,
        })),
        '',
      ),
    )
}
$('run').onclick = () =>
  task(async () => {
    const mode = $('mode').value,
      amount = $('amount').value,
      method = $('method').value
    const ids = amount === 'holdout' ? holdout : amount === 'all' ? samples : samples.slice(0, 10)
    const cases = (mode === 'all' ? ['clean', 'tilt', 'glare'] : [mode]).flatMap((kind) =>
      ids.map((id) => ({
        kind,
        id,
        file: 'samples/' + id + '/' + kind + '.jpg',
        cropped: kind === 'clean',
      })),
    )
    await batch(
      cases,
      'Run ' +
        ++run +
        ' · ' +
        $('amount').selectedOptions[0].text +
        ' · ' +
        $('mode').selectedOptions[0].text,
      method === 'all' ? methods : [method],
    )
  })
$('abort').onclick = () => {
  stopping = true
  $('abort').disabled = true
}
$('clear').onclick = () => {
  if (!log.length || !confirm('Clear trial results for this tab?')) return
  log.length = 0
  if (current) current.row = null
  visible('labels', false)
  refresh()
}
$('filter').onchange = historyRows
document.querySelectorAll('.export').forEach((btn) => (btn.onclick = download))

function choices() {
  const q = $('search').value.trim().toLowerCase().replaceAll('#', '')
  const candidates = cards
    .filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        String(c.set + ' ' + c.number)
          .toLowerCase()
          .startsWith(q),
    )
    .slice(0, 30)
  $('choices').innerHTML =
    candidates
      .map(
        (c) => '<button class="choice" data-actual="' + c.id + '">' + thumb(c) + printInfo(c) + '</button>',
      )
      .join('') || '<p>No matches. Try part of the name.</p>'
}
function picker(row) {
  if (!row) return
  pickerRow = row
  $('search').value = ''
  choices()
  $('picker').showModal()
  $('search').focus()
}
function save(row, id) {
  row.expected = Number(id)
  $('picker').close()
  if (current) showPicks()
  refresh()
}
$('search').oninput = choices
$('close').onclick = () => $('picker').close()
$('negative').onclick = () => save(pickerRow, 0)
$('other').onclick = () => picker(current.row)
$('rows').onclick = (e) => {
  const button = e.target.closest('[data-label]')
  if (button) picker(log[Number(button.dataset.label) - 1])
}
for (const id of ['picks', 'choices'])
  $(id).onclick = (e) => {
    const button = e.target.closest('[data-actual]')
    if (button) save(id === 'picks' ? current.row : pickerRow, button.dataset.actual)
  }

async function start() {
  lock(true)
  try {
    await init()
    cards.forEach((c) => byId.set(c.id, c))
    $('status').textContent = cards.length.toLocaleString('en-US') + ' cards indexed'
    $('status').className = 'ready'
    $('status').title = 'LorcanaJSON ' + meta.date + ' · ' + cards.length + ' / ' + meta.total + ' entries'
    if (meta.total !== cards.length)
      message('Partial catalog. ' + (meta.total - cards.length) + ' reference images were unavailable.')
    try {
      samples = await fetch('samples.json').then((r) => (r.ok ? r.json() : []))
      holdout = await fetch('holdout.json').then((r) => (r.ok ? r.json() : []))
    } catch {
      message('The simulation files are unavailable. You can still use your own photos.')
    }
    $('amount').options[0].text = 'Quick · ' + Math.min(10, samples.length) + ' cards'
    $('amount').options[1].text = 'Original ' + samples.length
    $('amount').options[2].text = 'Held-out ' + holdout.length
    $('amount').options[2].disabled = !holdout.length
    $('samplecount').textContent = samples.length + holdout.length + ' cards × 3 conditions'
    if (samples.length) {
      $('loading').textContent = 'Running sample…'
      try {
        await demo()
      } catch (e) {
        message('Sample unavailable. ' + e.message)
      }
    }
    if (!current) {
      $('source').textContent = 'Ready to scan'
      $('cropstate').textContent = 'Waiting for card'
    }
    visible('loading', false)
    lock(false)
    refresh()
  } catch (e) {
    $('status').textContent = 'Setup required'
    $('loading').textContent = 'Recognition unavailable'
    message('Could not start the scanner. ' + (e.message || String(e)))
  }
}
start()

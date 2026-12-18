import { methods } from './match.js'
export const byId = new Map()
export const log = []
export const $ = (id) => document.getElementById(id)
export const esc = (x) =>
  String(x)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
export const badge = (method) => '<span class="method ' + method + '">' + method + '</span>'
export function thumb(card) {
  const i = card.idx
  const style =
    'background-image:url(thumbs/' +
    Math.floor(i / 100) +
    '.jpg);background-position:' +
    ((i % 10) * 100) / 9 +
    '% ' +
    ((Math.floor(i / 10) % 10) * 100) / 9 +
    '%'
  return '<span class="thumb" style="' + style + '"></span>'
}
export const label = (id) =>
  id === 0 ? 'Outside catalog' : id == null ? 'Unlabeled' : (byId.get(id)?.label ?? 'Missing ID')
const fmt = (x) => (Number.isFinite(x) ? x.toFixed(1) + ' ms' : '—')
const pct = (a, n) => (n ? ((100 * a) / n).toFixed(1) + '%' : '—')
function quantile(arr, q) {
  const sorted = arr.filter(Number.isFinite).sort((a, b) => a - b)
  return sorted[Math.ceil(q * sorted.length) - 1]
}
function table(header, rows) {
  return (
    '<div class="scroll"><table><thead><tr>' +
    header.map((x) => '<th>' + x + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows.map((row) => '<tr>' + row.map((v) => '<td>' + v + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div>'
  )
}
export function hits(row, method) {
  const top = row.results.find((r) => r.method === method)?.top || []
  if (!row.expected) return { top }
  const group = byId.get(row.expected)?.group
  return {
    top,
    art: top[0] != null && byId.get(top[0].id).group === group,
    art3: top.some((h) => byId.get(h.id).group === group),
    exact: top[0]?.id === row.expected,
    exact3: top.some((h) => h.id === row.expected),
  }
}
export function stats() {
  const groups = new Map()
  for (const entry of log) {
    const key = entry.batch || 'Your photos & camera'
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(entry)
  }
  $('stats').innerHTML =
    '<h2>Results by run</h2>' +
    (log.length ? '' : '<p>Run a simulation or label your own scans to measure accuracy.</p>') +
    Array.from(groups)
      .reverse()
      .map(([title, entries]) => {
        const known = entries.filter((e) => e.expected)
        const outside = entries.filter((e) => e.expected === 0)
        const detected = known.filter((e) => e.detected)
        const rows = methods
          .filter((m) => entries.some((e) => e.enabled.includes(m)))
          .map((m) => {
            const trials = known.filter((e) => e.enabled.includes(m))
            const results = trials.map((e) => hits(e, m))
            const times = entries.map((e) => e.results.find((r) => r.method === m)?.ms)
            return [
              badge(m),
              ...['art', 'art3', 'exact', 'exact3'].map((k) =>
                pct(results.filter((r) => r[k]).length, trials.length),
              ),
              fmt(quantile(times, 0.5)),
              fmt(quantile(times, 0.95)),
              entries.filter((e) => e.results.some((r) => r.method === m && r.error)).length,
            ]
          })
        return (
          '<h3>' +
          esc(title) +
          '</h3><p>' +
          entries.length +
          ' trials · ' +
          known.length +
          ' labeled cards · ' +
          detected.length +
          ' reached matching' +
          (outside.length
            ? ' · ' +
              outside.filter((e) => e.results.some((r) => r.top.length)).length +
              '/' +
              outside.length +
              ' outside-catalog trials returned candidates'
            : '') +
          '</p>' +
          table(
            ['Matcher', 'Art #1', 'Art top 3', 'Print #1', 'Print top 3', 'Median', 'P95', 'Errors'],
            rows,
          )
        )
      })
      .join('') +
    '<p>Art groups are estimates based on similar artwork and matching names. Print requires the same catalog ID. A missed crop counts as wrong. Timings include the first model load if cold and exclude shared image preparation, which is recorded in the CSV.</p>'
}
export function historyRows() {
  const filter = $('filter').value
  const filtered = log.filter(
    (e) =>
      ({
        all: true,
        real: !e.batch,
        bench: !!e.batch,
        miss:
          e.expected === 0
            ? e.results.some((r) => r.top.length)
            : !e.detected || (e.expected && e.enabled.some((m) => !hits(e, m).exact)),
        unlabeled: e.expected == null,
      })[filter],
  )
  const rows = filtered.reverse().map((e) => [
    '#' + e.n + ' · ' + esc(e.kind),
    esc(label(e.expected)) + (e.batch ? '' : ' <button data-label="' + e.n + '">Label</button>'),
    ...methods.map((m) => {
      const h = hits(e, m)
      const tip = esc(h.top.map((candidate) => label(candidate.id)).join(' / '))
      const v = e.results.find((r) => r.method === m)
      return !e.enabled.includes(m)
        ? '—'
        : v?.error
          ? 'Error'
          : !e.detected
            ? 'No crop'
            : !h.top.length
              ? 'No votes'
              : '<span title="' +
                tip +
                '" class="' +
                (e.expected == null ? '' : h.exact ? 'good' : 'bad') +
                '">' +
                esc(label(h.top[0].id)) +
                '</span>'
    }),
    fmt(e.ms),
  ])
  $('rows').innerHTML = rows.length
    ? table(['Source', 'Actual print', ...methods, 'Total'], rows)
    : '<p>No matching trials yet.</p>'
}
export function download() {
  const fields = [
    'trial',
    'batch',
    'source',
    'catalog_date',
    'expected_id',
    'actual',
    'crop',
    'detected',
    'prep_ms',
    'total_ms',
    'method',
    'match_ms',
    'error',
    'art_1',
    'art_3',
    'print_1',
    'print_3',
    'top1_id',
    'top1_name',
    'score1',
    'top2_id',
    'top2_name',
    'score2',
    'top3_id',
    'top3_name',
    'score3',
  ]
  const lines = [fields]
  for (const e of log)
    for (const m of e.enabled) {
      const r = e.results.find((x) => x.method === m),
        h = hits(e, m)
      const row = [
        e.n,
        e.batch,
        e.kind,
        e.date,
        e.expected,
        label(e.expected),
        e.crop,
        e.detected,
        e.prep,
        e.ms,
        m,
        r?.ms,
        r?.error || e.error,
        h.art,
        h.art3,
        h.exact,
        h.exact3,
      ]
      for (let i = 0; i < 3; i++) {
        const c = h.top[i]
        row.push(c?.id, c ? label(c.id) : '', c?.score)
      }
      lines.push(row)
    }
  const csv = lines
    .map((row) =>
      row
        .map((x) => {
          const value = String(x ?? '')
          const safe = typeof x === 'string' && /^[=+@\-\t\r]/.test(value) ? "'" + value : value
          return '"' + safe.replaceAll('"', '""') + '"'
        })
        .join(','),
    )
    .join('\r\n')
  const a = document.createElement('a')
  a.download = 'lorcana-artwork-trials.csv'
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

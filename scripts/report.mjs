#!/usr/bin/env node
// Turns the raw samples of the latest complete run of each platform into results/RESULTS.md and results/summary.json.
// Usage: node scripts/report.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const RAW_DIR = join(ROOT, 'results', 'raw')
const LIBRARIES = ['axios', 'ky', 'ofetch']
const BASELINE = 'axios'

const quantile = (sorted, q) => {
    if (!sorted.length) return null
    const pos = (sorted.length - 1) * q
    const lo = Math.floor(pos)
    const hi = Math.ceil(pos)
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}
const stats = (values) => {
    const sorted = values.filter((v) => v !== null && v !== undefined).sort((a, b) => a - b)
    return { median: quantile(sorted, 0.5), p25: quantile(sorted, 0.25), p75: quantile(sorted, 0.75), p95: quantile(sorted, 0.95) }
}
const fmt = (n, digits = 1) => (n === null || n === undefined ? '–' : n.toFixed(digits))

const readRun = (file) => readFileSync(join(RAW_DIR, file), 'utf8').trim().split('\n').map((l) => JSON.parse(l))

/** The latest run of each platform which reached its end */
const latestRuns = () => {
    if (!existsSync(RAW_DIR)) return {}
    const runs = {}
    for (const file of readdirSync(RAW_DIR).filter((f) => f.endsWith('.jsonl')).sort()) {
        const entries = readRun(file)
        if (!entries.some((e) => e.type === 'done')) continue
        runs[entries[0].platform] = { file, entries }
    }
    return runs
}

const libraryVersions = () =>
    Object.fromEntries(
        ['react-native', ...LIBRARIES].map((name) => [
            name,
            JSON.parse(readFileSync(join(ROOT, 'app', 'node_modules', name, 'package.json'), 'utf8')).version,
        ])
    )

const summarize = (entries) => {
    const meta = entries.find((e) => e.type === 'meta')
    const scenarios = entries
        .filter((e) => e.type === 'scenario')
        .map(({ scenario, samples }) => {
            const order = ['axios', 'fetch', 'xhr', 'ky', 'ofetch']
            const transports = [...new Set(samples.map((s) => s.transport))].sort((a, b) => order.indexOf(a) - order.indexOf(b))
            const rows = transports.map((transport) => {
                const own = samples.filter((s) => s.transport === transport)
                const ok = own.filter((s) => s.ok)
                return {
                    transport,
                    n: own.length,
                    failures: own.length - ok.length,
                    errors: [...new Set(own.filter((s) => !s.ok).map((s) => s.error))],
                    ms: stats(ok.map((s) => s.ms)),
                    allocKB: stats(ok.map((s) => s.allocKB)).median,
                }
            })
            return { scenario, rows }
        })
    return { config: meta?.config, device: meta?.device, timerZeroMedianMs: meta?.timerZeroMedianMs, scenarios }
}

const SCENARIO_LABELS = {
    getSmall: 'GET JSON ~1 KB',
    getMedium: 'GET JSON ~130 KB',
    getLarge: 'GET JSON ~1 MB',
    postJson: 'POST JSON ~8 KB',
    upload: 'POST multipart 1 MB file',
    burst: '10 parallel GET ~130 KB',
}

const deviceLabel = (device) => {
    if (!device) return 'unknown device'
    const c = device.constants ?? {}
    return device.os === 'android'
        ? `Android ${c.Release ?? device.version} (API ${device.version}), ${c.Manufacturer ?? ''} ${c.Model ?? ''}`.trim()
        : `iOS ${device.version}${c.isMacCatalyst ? ' (Mac Catalyst)' : ''}`
}

const markdownFor = (platform, summary, file) => {
    const lines = [
        `### ${platform === 'ios' ? 'iOS' : 'Android'}`,
        '',
        `${deviceLabel(summary.device)}, release build, ${summary.config?.iterations} iterations per library and scenario after ${summary.config?.warmup} warmup (\`results/raw/${file}\`).`,
        '',
        `A \`setTimeout(0)\` fires after ${fmt(summary.timerZeroMedianMs)} ms (median) on this device.`,
        '',
        '| Scenario | Library | Median ms | p25–p75 ms | p95 ms | vs axios | JS alloc KB | Failures |',
        '|---|---|---:|---:|---:|---:|---:|---:|',
    ]
    for (const { scenario, rows } of summary.scenarios) {
        const base = rows.find((r) => r.transport === BASELINE)?.ms.median
        for (const r of rows) {
            const delta = base && r.ms.median !== null ? `${r.ms.median >= base ? '+' : ''}${(((r.ms.median - base) / base) * 100).toFixed(0)} %` : '–'
            lines.push(
                `| ${SCENARIO_LABELS[scenario] ?? scenario} | ${r.transport} | ${fmt(r.ms.median)} | ${fmt(r.ms.p25)}–${fmt(r.ms.p75)} | ${fmt(r.ms.p95)} | ${r.transport === BASELINE ? '–' : delta} | ${fmt(r.allocKB, 0)} | ${r.failures ? `${r.failures} (${r.errors.join(', ')})` : 0} |`
            )
        }
    }
    return lines.join('\n')
}

const bundleSizeMarkdown = () => {
    const file = join(ROOT, 'results', 'bundle-size.json')
    if (!existsSync(file)) return null
    const sizes = JSON.parse(readFileSync(file, 'utf8'))
    return [
        '### Bundle size',
        '',
        `Added to a release bundle (minified JS, then Hermes bytecode with \`hermesc -O\`) by importing each library, ${sizes.platform} bundle.`,
        '',
        '| Library | JS KB | JS gzip KB | Hermes bytecode KB |',
        '|---|---:|---:|---:|',
        ...sizes.rows.map((r) => `| ${r.transport} | ${fmt(r.jsKB)} | ${fmt(r.gzipKB)} | ${fmt(r.hbcKB)} |`),
    ].join('\n')
}

export const writeReport = () => {
    const runs = latestRuns()
    const versions = libraryVersions()
    const summaries = Object.fromEntries(Object.entries(runs).map(([p, { entries }]) => [p, summarize(entries)]))
    writeFileSync(join(ROOT, 'results', 'summary.json'), JSON.stringify({ versions, summaries }, null, 1))
    const sections = [
        '# Results',
        '',
        `Generated by \`node scripts/report.mjs\` on ${new Date().toISOString().slice(0, 10)}. Versions: ${Object.entries(versions).map(([k, v]) => `${k} ${v}`).join(', ')}.`,
        '',
        ...Object.entries(summaries).flatMap(([p, s]) => [markdownFor(p, s, runs[p].file), '']),
        bundleSizeMarkdown() ?? '',
    ]
    writeFileSync(join(ROOT, 'results', 'RESULTS.md'), sections.join('\n').trimEnd() + '\n')
    console.log(`wrote results/RESULTS.md (${Object.keys(summaries).join(', ') || 'no complete run yet'})`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    writeReport()
}

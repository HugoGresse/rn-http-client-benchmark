#!/usr/bin/env node
// What each library adds to a release bundle: one entry per library on top of a bare React Native entry, bundled
// minified by Metro, then compiled to Hermes bytecode. Usage: node scripts/bundle-size.mjs [android|ios]
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { ROOT, writeReport } from './report.mjs'

const APP = join(ROOT, 'app')
const platform = process.argv[2] ?? 'android'
const ENTRIES_DIR = join(APP, 'bundle-entries')
const HERMESC = join(APP, 'node_modules', 'hermes-compiler', 'hermesc', process.platform === 'darwin' ? 'osx-bin' : 'linux64-bin', 'hermesc')

// Each entry keeps its transport alive through a global, so nothing is tree-shaken away
const ENTRIES = {
    baseline: "import 'react-native'\n",
    axios: "import 'react-native'\nimport { axiosTransport } from '../src/transports/axiosTransport'\nglobalThis.__transport = axiosTransport\n",
    fetch: "import 'react-native'\nimport { fetchTransport } from '../src/transports/fetchTransport'\nglobalThis.__transport = fetchTransport\n",
    xhr: "import 'react-native'\nimport { xhrTransport } from '../src/transports/xhrTransport'\nglobalThis.__transport = xhrTransport\n",
    ky: "import 'react-native'\nimport { kyTransport } from '../src/transports/kyTransport'\nglobalThis.__transport = kyTransport\n",
    ofetch: "import 'react-native'\nimport { ofetchTransport } from '../src/transports/ofetchTransport'\nglobalThis.__transport = ofetchTransport\n",
}

mkdirSync(ENTRIES_DIR, { recursive: true })
const out = mkdtempSync(join(tmpdir(), 'rn-http-bench-'))
const sizes = {}
try {
    for (const [name, source] of Object.entries(ENTRIES)) {
        const entry = join(ENTRIES_DIR, `${name}.js`)
        writeFileSync(entry, source)
        const bundle = join(out, `${name}.js`)
        const hbc = join(out, `${name}.hbc`)
        console.log(`bundling ${name}`)
        execFileSync(
            'npx',
            ['react-native', 'bundle', '--platform', platform, '--dev', 'false', '--minify', 'true', '--entry-file', entry, '--bundle-output', bundle, '--reset-cache'],
            { cwd: APP, stdio: 'ignore' }
        )
        execFileSync(HERMESC, ['-emit-binary', '-O', '-w', '-out', hbc, bundle])
        const js = readFileSync(bundle)
        sizes[name] = { js: js.length, gzip: gzipSync(js, { level: 9 }).length, hbc: statSync(hbc).size }
    }
} finally {
    rmSync(out, { recursive: true, force: true })
    rmSync(ENTRIES_DIR, { recursive: true, force: true })
}

const base = sizes.baseline
const rows = Object.entries(sizes)
    .filter(([name]) => name !== 'baseline')
    .map(([transport, s]) => ({
        transport,
        jsKB: (s.js - base.js) / 1024,
        gzipKB: (s.gzip - base.gzip) / 1024,
        hbcKB: (s.hbc - base.hbc) / 1024,
    }))
writeFileSync(join(ROOT, 'results', 'bundle-size.json'), JSON.stringify({ platform, baseline: base, rows }, null, 1))
console.table(rows)
writeReport()

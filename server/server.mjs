// Deterministic local server for the benchmark: fixed payloads, no compression, no artificial latency, so the
// numbers measure the client stack (JS library + React Native networking), not the network or a backend.
import { createServer } from 'node:http'
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = Number(process.env.PORT ?? 8790)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const RAW_DIR = join(ROOT, 'results', 'raw')
mkdirSync(RAW_DIR, { recursive: true })

/** Seeded PRNG, so every run serves byte-identical payloads */
const mulberry32 = (seed) => () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const WORDS = 'rosa canina quercus robur bellis perennis taraxacum officinale achillea millefolium plantago major'.split(' ')

/** A list of species-like records, the shape a plant identification API answers */
const buildJson = (count, seed) => {
    const random = mulberry32(seed)
    const word = () => WORDS[Math.floor(random() * WORDS.length)]
    return JSON.stringify({
        page: 0,
        count,
        results: Array.from({ length: count }, (_, i) => ({
            id: `sp-${seed}-${i}`,
            name: `${word()} ${word()}`,
            author: `${word()} (${Math.floor(random() * 2000)})`,
            score: Math.round(random() * 1e6) / 1e6,
            family: { name: word(), id: Math.floor(random() * 1e6) },
            commonNames: [word(), word(), word()],
            images: Array.from({ length: 3 }, (__, j) => ({
                organ: word(),
                url: `https://images.example.org/${seed}/${i}/${j}.jpg`,
                author: word(),
                license: 'cc-by-sa',
            })),
        })),
    })
}

// ~1 KB, ~120 KB (a page of 100 species), ~1 MB
const JSON_PAYLOADS = {
    small: Buffer.from(buildJson(2, 1)),
    medium: Buffer.from(buildJson(150, 2)),
    large: Buffer.from(buildJson(1250, 3)),
}

/** 1 MB of pseudo-random bytes standing for a camera photo, uploaded by the multipart scenario */
const PHOTO = (() => {
    const random = mulberry32(42)
    const bytes = Buffer.alloc(1024 * 1024)
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(random() * 256)
    bytes[0] = 0xff
    bytes[1] = 0xd8
    return bytes
})()

const DEFAULT_CONFIG = {
    iterations: Number(process.env.ITERATIONS ?? 30),
    warmup: Number(process.env.WARMUP ?? 3),
    scenarios: (process.env.SCENARIOS ?? 'getSmall,getMedium,getLarge,postJson,upload,burst').split(','),
}
let pending = null

const readBody = (req) =>
    new Promise((resolve) => {
        const chunks = []
        req.on('data', (c) => chunks.push(c))
        req.on('end', () => resolve(Buffer.concat(chunks)))
    })

const send = (res, status, body, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': 'no-store' })
    res.end(body)
}

const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`)
    const path = url.pathname

    if (req.method === 'GET' && path.startsWith('/json/')) {
        const payload = JSON_PAYLOADS[path.slice('/json/'.length)]
        return payload ? send(res, 200, payload) : send(res, 404, Buffer.from('{"error":"unknown size"}'))
    }
    if (req.method === 'GET' && path === '/photo.jpg') {
        return send(res, 200, PHOTO, 'image/jpeg')
    }
    if (req.method === 'POST' && path === '/echo') {
        const body = await readBody(req)
        return send(res, 200, Buffer.from(JSON.stringify({ received: body.length, saved: true })))
    }
    if (req.method === 'POST' && path === '/upload') {
        const body = await readBody(req)
        const isMultipart = (req.headers['content-type'] ?? '').startsWith('multipart/form-data')
        return send(res, isMultipart ? 200 : 400, Buffer.from(JSON.stringify({ id: 'img-1', received: body.length })))
    }
    // The app polls this: a run is handed out once, then the app reports to /results
    if (req.method === 'GET' && path === '/config') {
        const config = pending
        pending = null
        return send(res, 200, Buffer.from(JSON.stringify(config ?? { idle: true })))
    }
    if (req.method === 'POST' && path === '/start') {
        const body = JSON.parse((await readBody(req)).toString() || '{}')
        pending = { ...DEFAULT_CONFIG, ...body, runId: body.runId ?? `${Date.now()}` }
        return send(res, 200, Buffer.from(JSON.stringify(pending)))
    }
    if (req.method === 'POST' && path === '/results') {
        const body = (await readBody(req)).toString()
        const { platform, runId } = JSON.parse(body)
        appendFileSync(join(RAW_DIR, `${platform}-${runId}.jsonl`), body + '\n')
        return send(res, 200, Buffer.from('{"ok":true}'))
    }
    return send(res, 404, Buffer.from('{"error":"not found"}'))
})

server.listen(PORT, () => {
    const sizes = Object.entries(JSON_PAYLOADS).map(([k, v]) => `${k} ${(v.length / 1024).toFixed(0)} KB`)
    console.log(`benchmark server on :${PORT} (json: ${sizes.join(', ')})`)
})

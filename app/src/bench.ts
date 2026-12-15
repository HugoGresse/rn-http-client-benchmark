import { Platform } from 'react-native'
import { TRANSPORTS } from './transports'
import type { BenchRequest, Transport } from './transports/types'

/** Android reaches it through `adb reverse tcp:8790 tcp:8790` */
export const SERVER = 'http://localhost:8790'
const TIMEOUT_MS = 30000
const BURST_SIZE = 10
const PAUSE_MS = 30

export type BenchConfig = {
    runId: string
    iterations: number
    warmup: number
    scenarios: string[]
    transports?: string[]
}

type Sample = {
    transport: string
    iteration: number
    ms: number
    allocKB: number | null
    ok: boolean
    error?: string
}

type HermesStats = { js_totalAllocatedBytes?: number }
type HermesGlobal = { HermesInternal?: { getInstrumentedStats?: () => HermesStats } }

const totalAllocatedBytes = (): number | null =>
    (globalThis as HermesGlobal).HermesInternal?.getInstrumentedStats?.().js_totalAllocatedBytes ?? null

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const POST_BODY = {
    observation: {
        images: Array.from({ length: 5 }, (_, i) => ({ url: `https://images.example.org/upload/${i}.jpg`, organ: 'leaf' })),
        location: { lat: 43.61, lon: 3.87, accuracy: 12 },
        notes: 'x'.repeat(8000),
    },
}

const buildPhotoForm = () => {
    const form = new FormData()
    // React Native's native networking reads the part from this uri; the same native path serves every library
    form.append('file', { uri: `${SERVER}/photo.jpg`, name: 'photo.jpg', type: 'image/jpeg' } as unknown as Blob)
    return form
}

type Scenario = (transport: Transport) => Promise<unknown>

const get = (path: string): BenchRequest => ({ method: 'GET', url: `${SERVER}${path}`, timeoutMs: TIMEOUT_MS })

const SCENARIOS: Record<string, Scenario> = {
    getSmall: (t) => t.request(get('/json/small')),
    getMedium: (t) => t.request(get('/json/medium')),
    getLarge: (t) => t.request(get('/json/large')),
    postJson: (t) => t.request({ method: 'POST', url: `${SERVER}/echo`, json: POST_BODY, timeoutMs: TIMEOUT_MS }),
    upload: (t) => t.request({ method: 'POST', url: `${SERVER}/upload`, form: buildPhotoForm(), timeoutMs: TIMEOUT_MS }),
    burst: (t) => Promise.all(Array.from({ length: BURST_SIZE }, () => t.request(get('/json/medium')))),
}

const measure = async (transport: Transport, scenario: Scenario, iteration: number): Promise<Sample> => {
    const allocBefore = totalAllocatedBytes()
    const t0 = performance.now()
    let error: string | undefined
    try {
        await scenario(transport)
    } catch (e) {
        error = e instanceof Error ? e.message : String(e)
    }
    const ms = performance.now() - t0
    const allocAfter = totalAllocatedBytes()
    return {
        transport: transport.name,
        iteration,
        ms: Math.round(ms * 100) / 100,
        allocKB: allocBefore === null || allocAfter === null ? null : Math.round((allocAfter - allocBefore) / 1024),
        ok: !error,
        error,
    }
}

/** How long a setTimeout(0) takes to fire: whatwg-fetch resolves every response through one */
const probeTimerZero = async () => {
    const samples: number[] = []
    for (let i = 0; i < 30; i++) {
        const t0 = performance.now()
        await wait(0)
        samples.push(performance.now() - t0)
        await wait(PAUSE_MS)
    }
    samples.sort((a, b) => a - b)
    return Math.round(samples[Math.floor(samples.length / 2)] * 100) / 100
}

const report = (body: Record<string, unknown>) =>
    fetch(`${SERVER}/results`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: Platform.OS, ...body }),
    }).catch(() => null)

/**
 * Every iteration runs each library once, in an order rotated by one each iteration (a Latin square), so no library
 * always goes first or always follows the same one. The warmup iterations are run and dropped.
 */
export const runBench = async (config: BenchConfig, onProgress: (status: string) => void) => {
    const transports = TRANSPORTS.filter((t) => !config.transports || config.transports.includes(t.name))
    await report({
        runId: config.runId,
        type: 'meta',
        config,
        device: { os: Platform.OS, version: Platform.Version, constants: Platform.constants },
        timerZeroMedianMs: await probeTimerZero(),
    })
    for (const name of config.scenarios) {
        const scenario = SCENARIOS[name]
        if (!scenario) {
            continue
        }
        const samples: Sample[] = []
        for (let i = -config.warmup; i < config.iterations; i++) {
            onProgress(`${name} ${i + 1}/${config.iterations}`)
            const offset = (i + config.warmup) % transports.length
            const order = [...transports.slice(offset), ...transports.slice(0, offset)]
            for (const transport of order) {
                const sample = await measure(transport, scenario, i)
                if (i >= 0) {
                    samples.push(sample)
                }
                await wait(PAUSE_MS)
            }
        }
        await report({ runId: config.runId, type: 'scenario', scenario: name, samples })
    }
    await report({ runId: config.runId, type: 'done' })
    onProgress('done')
}

export const pollConfig = async (): Promise<BenchConfig | null> => {
    try {
        const response = await fetch(`${SERVER}/config`)
        const config = (await response.json()) as BenchConfig & { idle?: boolean }
        return config.idle ? null : config
    } catch {
        return null
    }
}

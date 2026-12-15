#!/usr/bin/env node
// Builds the app in release, installs it, starts a run on the local server and waits for the results.
// Usage: node scripts/run.mjs <ios|android> [--iterations 30] [--warmup 3] [--skip-build]
//        [--device <simulator udid | adb serial>] [--scenarios getSmall,getMedium] [--transports axios,fetch]
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { ROOT, writeReport } from './report.mjs'

const APP = join(ROOT, 'app')
const BUNDLE_ID_IOS = 'org.reactjs.native.example.RNHttpBench'
const PACKAGE_ANDROID = 'com.rnhttpbench'
const SERVER_URL = 'http://localhost:8790'

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        iterations: { type: 'string', default: '30' },
        warmup: { type: 'string', default: '3' },
        'skip-build': { type: 'boolean', default: false },
        device: { type: 'string' },
        scenarios: { type: 'string' },
        transports: { type: 'string' },
    },
})
const platform = positionals[0]
if (platform !== 'ios' && platform !== 'android') {
    console.error('usage: node scripts/run.mjs <ios|android> [options]')
    process.exit(1)
}

const run = (cmd, args, options = {}) => {
    console.log(`$ ${cmd} ${args.join(' ')}`)
    return execFileSync(cmd, args, { stdio: 'inherit', ...options })
}
const output = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' })
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const bootedSimulator = () => {
    const devices = JSON.parse(output('xcrun', ['simctl', 'list', 'devices', 'booted', '-j'])).devices
    const booted = Object.values(devices).flat()
    if (!booted.length) throw new Error('No booted simulator: boot one or pass --device <udid>')
    return booted[0].udid
}

const iosApp = () => join(APP, 'build', 'ios', 'Build', 'Products', 'Release-iphonesimulator', 'RNHttpBench.app')

const buildAndInstall = {
    ios: (device) => {
        if (!values['skip-build']) {
            run(
                'xcodebuild',
                [
                    '-workspace', 'ios/RNHttpBench.xcworkspace',
                    '-scheme', 'RNHttpBench',
                    '-configuration', 'Release',
                    '-sdk', 'iphonesimulator',
                    '-destination', `id=${device}`,
                    '-derivedDataPath', 'build/ios',
                    '-quiet',
                ],
                { cwd: APP, env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' } }
            )
        }
        try {
            execFileSync('xcrun', ['simctl', 'terminate', device, BUNDLE_ID_IOS], { stdio: 'ignore' })
        } catch {
            // Not running
        }
        run('xcrun', ['simctl', 'install', device, iosApp()])
        run('xcrun', ['simctl', 'launch', device, BUNDLE_ID_IOS])
    },
    android: (device) => {
        const adb = (...args) => run('adb', ['-s', device, ...args])
        const abi = output('adb', ['-s', device, 'shell', 'getprop', 'ro.product.cpu.abi']).trim()
        if (!values['skip-build']) {
            run('./gradlew', ['assembleRelease', `-PreactNativeArchitectures=${abi}`, '--quiet'], {
                cwd: join(APP, 'android'),
            })
        }
        adb('reverse', 'tcp:8790', 'tcp:8790')
        adb('install', '-r', join(APP, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'))
        adb('shell', 'am', 'force-stop', PACKAGE_ANDROID)
        adb('shell', 'am', 'start', '-n', `${PACKAGE_ANDROID}/.MainActivity`)
    },
}

const defaultDevice = () =>
    platform === 'ios'
        ? bootedSimulator()
        : output('adb', ['devices']).split('\n').slice(1).find((l) => l.endsWith('\tdevice'))?.split('\t')[0]

const isServerUp = async () => {
    try {
        await fetch(`${SERVER_URL}/config-probe`)
        return true
    } catch {
        return false
    }
}

const main = async () => {
    const device = values.device ?? defaultDevice()
    if (!device) throw new Error('No device: pass --device')

    let server = null
    if (!(await isServerUp())) {
        server = spawn('node', [join(ROOT, 'server', 'server.mjs')], { stdio: 'inherit' })
        await wait(1000)
    }

    try {
        buildAndInstall[platform](device)
        const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}`
        const body = {
            runId,
            iterations: Number(values.iterations),
            warmup: Number(values.warmup),
            ...(values.scenarios ? { scenarios: values.scenarios.split(',') } : {}),
            ...(values.transports ? { transports: values.transports.split(',') } : {}),
        }
        // Let the app settle after launch before the run starts
        await wait(5000)
        await fetch(`${SERVER_URL}/start`, { method: 'POST', body: JSON.stringify(body) })
        console.log(`run ${runId} started on ${platform} ${device}`)

        const rawFile = join(ROOT, 'results', 'raw', `${platform}-${runId}.jsonl`)
        const deadline = Date.now() + 60 * 60 * 1000
        let lastCount = 0
        while (Date.now() < deadline) {
            const lines = existsSync(rawFile) ? readFileSync(rawFile, 'utf8').trim().split('\n') : []
            if (lines.length !== lastCount) {
                lastCount = lines.length
                const last = JSON.parse(lines[lines.length - 1])
                console.log(`  ${last.type}${last.scenario ? ` ${last.scenario}` : ''}`)
                if (last.type === 'done') break
            }
            await wait(2000)
        }
        writeReport()
    } finally {
        server?.kill()
    }
}

main().catch((error) => {
    console.error(error)
    process.exit(1)
})

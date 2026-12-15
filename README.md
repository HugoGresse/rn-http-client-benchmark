# React Native HTTP client benchmark

How much a JavaScript HTTP client costs per request in a React Native app, measured in release builds on iOS and
Android: **axios**, the global **fetch**, a bare **XMLHttpRequest**, **ky** and **ofetch**.

The numbers are in [results/RESULTS.md](results/RESULTS.md), the raw samples in [results/raw/](results/raw/).

## Summary

React Native 0.86.2, release builds, local server (details and every scenario in the results):

- **fetch, ky and ofetch pay about one frame per request**: +7 to +15 ms on iOS and +8 to +18 ms on Android over
  axios (medians), whatever the payload. Small requests take 3× as long; on a real network the same milliseconds hide
  in the round trip, but they stay on the JS thread.
- **A bare XMLHttpRequest is on par with axios** (faster on 8 of the 12 platform × scenario medians, −19 % to +11 %;
  the Android upload, +22 %, is within that scenario's spread) and allocates the least JS memory: under a third of
  axios' on small requests.
- **Bundle size** added to a release bundle: axios 127 KB of Hermes bytecode, ky 111 KB, ofetch 48 KB, fetch and XHR
  ~2 KB (built into React Native).

## What it measures

Every library runs the same requests against a local server which answers fixed payloads at once, with no
compression and no artificial latency. What is left is the client stack: the library, React Native's networking
module and the JS work to read the answer.

| Scenario | Request |
|---|---|
| GET JSON ~1 KB | `GET /json/small`, 2 records |
| GET JSON ~130 KB | `GET /json/medium`, 150 records (a page of a list) |
| GET JSON ~1 MB | `GET /json/large`, 1250 records |
| POST JSON ~8 KB | `POST /echo` with a JSON body |
| POST multipart 1 MB file | `POST /upload`, a multipart form whose file part React Native's native networking reads from a uri |
| 10 parallel GET ~130 KB | 10 × `GET /json/medium` at once, total time |

For each request: the wall time from the call to the parsed body (`performance.now()`), and the JS memory allocated
meanwhile (`HermesInternal.getInstrumentedStats().js_totalAllocatedBytes`).

Every library uses the same options: JSON accepted, a 30 s timeout, no retry, the parsed JSON body returned.

## Method

- **Release builds** (Hermes bytecode, no dev mode, no Metro), on an iOS simulator and an Android emulator.
- **Interleaved**: each iteration runs every library once, in an order rotated by one at each iteration (a Latin
  square), so no library always runs first or always follows the same one. 3 warmup iterations are dropped, then 30
  are kept per library and scenario. 30 ms pause between requests.
- **Deterministic payloads**: the server builds them from a seeded generator, byte-identical across runs.
- The app polls the server for a run, so the runner never touches the UI.
- Medians and quartiles, never means: a GC or a scheduler hiccup lands in p95, not in the median.

## Reproduce

Requirements: Node ≥ 22, Xcode with an iOS simulator, CocoaPods, the Android SDK with an emulator (or a device),
`adb` on the PATH.

```bash
cd app && npm ci && (cd ios && pod install) && cd ..
```

```bash
node scripts/run.mjs ios --device <simulator udid>
```

```bash
node scripts/run.mjs android --device emulator-5554
```

```bash
node scripts/bundle-size.mjs android
```

`run.mjs` starts the server when it is not running (`node server/server.mjs`, port 8790), builds the release app,
installs and launches it (Android: `adb reverse tcp:8790 tcp:8790`), starts a run and waits for its results, then
regenerates `results/RESULTS.md`. Options: `--iterations 30 --warmup 3 --skip-build --scenarios getSmall,getLarge
--transports axios,fetch`. `node scripts/report.mjs` rebuilds the report from the latest complete run of each
platform.

Close other apps and builds during a run: the numbers are a few milliseconds, CPU contention shows.

## Why fetch costs one frame

React Native's `fetch` is [whatwg-fetch](https://github.com/JakeChampion/fetch) on top of React Native's
`XMLHttpRequest`. Two things add to every request:

1. whatwg-fetch resolves the response inside a `setTimeout(…, 0)`. React Native's timers are driven by the frame
   callback, so a zero timeout fires on the next frame: ~16.7 ms at 60 Hz (the report shows the measured value).
2. It asks for the body as a `Blob`; `response.json()` then reads that blob back through the native `FileReader`
   module, one more asynchronous trip to native.

axios and a bare `XMLHttpRequest` read `responseText` in the `onload` callback directly. ky and ofetch are built on
`fetch`, so they inherit its cost. On a real network the per-request overhead is the same few milliseconds: small
next to a 200 ms round trip, but it adds up on screens that chain requests, and it sits on the JS thread.

## Limits

- Simulator and emulator, not physical devices: absolute times differ on a phone, the ranking is what to read.
- No network: localhost hides latency, TLS and bandwidth, which are the same for every library.
- One library at a time with its defaults. A library feature not used here (retries, hooks, interceptors) may cost
  more.

## Layout

- `app/`: the React Native app (bare template, React Native 0.86.2). `app/src/transports/` holds one file per library,
  `app/src/bench.ts` the scenarios and the measurement loop.
- `server/server.mjs`: the payloads and the run endpoints (`/config`, `/start`, `/results`), no dependency.
- `scripts/`: `run.mjs` (build, install, run), `report.mjs` (tables), `bundle-size.mjs` (size added by each library).

## License

MIT, see [LICENSE](LICENSE).

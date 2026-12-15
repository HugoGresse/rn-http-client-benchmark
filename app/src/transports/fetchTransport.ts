import { ACCEPT_JSON } from './types'
import type { Transport } from './types'

/** React Native's global fetch: whatwg-fetch over XMLHttpRequest, the response read as a Blob */
export const fetchTransport: Transport = {
    name: 'fetch',
    request: async ({ method, url, json, form, timeoutMs }) => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            const response = await fetch(url, {
                method,
                headers: json === undefined ? { Accept: ACCEPT_JSON } : { Accept: ACCEPT_JSON, 'Content-Type': 'application/json' },
                body: form ?? (json === undefined ? undefined : JSON.stringify(json)),
                signal: controller.signal,
            })
            const data: unknown = await response.json()
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`)
            }
            return { status: response.status, data }
        } finally {
            clearTimeout(timer)
        }
    },
}

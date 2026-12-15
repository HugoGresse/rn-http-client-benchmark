import { ofetch } from 'ofetch'
import type { Transport } from './types'

export const ofetchTransport: Transport = {
    name: 'ofetch',
    request: async ({ method, url, json, form, timeoutMs }) => {
        const response = await ofetch.raw(url, {
            method,
            body: form ?? (json as Record<string, unknown> | undefined),
            timeout: timeoutMs,
            retry: 0,
            responseType: 'json',
        })
        return { status: response.status, data: response._data }
    },
}

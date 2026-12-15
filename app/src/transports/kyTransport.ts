import ky from 'ky'
import type { Transport } from './types'

export const kyTransport: Transport = {
    name: 'ky',
    request: async ({ method, url, json, form, timeoutMs }) => {
        const response = await ky(url, {
            method,
            json: form ? undefined : json,
            body: form,
            timeout: timeoutMs,
            retry: 0,
        })
        return { status: response.status, data: await response.json() }
    },
}

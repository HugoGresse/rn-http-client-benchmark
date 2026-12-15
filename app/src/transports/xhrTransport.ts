import { ACCEPT_JSON } from './types'
import type { Transport } from './types'

/** A bare XMLHttpRequest with a text response, the layer axios and fetch both sit on in React Native */
export const xhrTransport: Transport = {
    name: 'xhr',
    request: ({ method, url, json, form, timeoutMs }) =>
        new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest()
            xhr.open(method, url, true)
            xhr.timeout = timeoutMs
            xhr.setRequestHeader('Accept', ACCEPT_JSON)
            if (json !== undefined) {
                xhr.setRequestHeader('Content-Type', 'application/json')
            }
            xhr.onload = () => {
                const data: unknown = xhr.responseText ? JSON.parse(xhr.responseText) : null
                if (xhr.status < 200 || xhr.status >= 300) {
                    reject(new Error(`HTTP ${xhr.status}`))
                    return
                }
                resolve({ status: xhr.status, data })
            }
            xhr.onerror = () => reject(new Error('Network request failed'))
            xhr.ontimeout = () => reject(new Error('Timeout'))
            xhr.send(form ?? (json === undefined ? null : JSON.stringify(json)))
        }),
}

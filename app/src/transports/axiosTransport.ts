import axios from 'axios'
import type { Transport } from './types'

const client = axios.create()

export const axiosTransport: Transport = {
    name: 'axios',
    request: async ({ method, url, json, form, timeoutMs }) => {
        const response = await client.request({
            method,
            url,
            data: form ?? json,
            headers: form ? { 'Content-Type': 'multipart/form-data' } : undefined,
            timeout: timeoutMs,
        })
        return { status: response.status, data: response.data }
    },
}

export type BenchRequest = {
    method: 'GET' | 'POST'
    url: string
    /** Sent as JSON */
    json?: unknown
    /** Sent as multipart */
    form?: FormData
    timeoutMs: number
}

export type BenchResponse = {
    status: number
    data: unknown
}

export type Transport = {
    name: string
    request: (request: BenchRequest) => Promise<BenchResponse>
}

export const ACCEPT_JSON = 'application/json, text/plain, */*'

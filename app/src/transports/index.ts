import { axiosTransport } from './axiosTransport'
import { fetchTransport } from './fetchTransport'
import { kyTransport } from './kyTransport'
import { ofetchTransport } from './ofetchTransport'
import { xhrTransport } from './xhrTransport'
import type { Transport } from './types'

export const TRANSPORTS: Transport[] = [axiosTransport, fetchTransport, xhrTransport, kyTransport, ofetchTransport]

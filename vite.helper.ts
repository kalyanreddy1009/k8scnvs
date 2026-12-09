import { readFileSync } from 'node:fs'
import type { IncomingHttpHeaders } from 'node:http'

interface PairingRequest {
  method?: string
  headers: IncomingHttpHeaders
}
interface PairingResponse {
  writeHead(status: number, headers: Record<string, string>): unknown
  end(body?: string): unknown
}

// Fetch Metadata is not OS-principal authentication. Optional helpers require one trusted OS user per network namespace.
export function createHelperPairingMiddleware(sessionFile: string, origin: string) {
  const expectedHost = new URL(origin).host
  return (request: PairingRequest, response: PairingResponse): void => {
    const fail = (status: number, code: string) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      response.end(JSON.stringify({ error: { code, message: 'Helper pairing is unavailable.', retryable: true } }))
    }
    if (
      request.method !== 'GET' ||
      request.headers.host !== expectedHost ||
      request.headers['sec-fetch-site'] !== 'same-origin'
    ) {
      fail(403, 'PAIRING_FORBIDDEN')
      return
    }
    try {
      const pairing = JSON.parse(readFileSync(sessionFile, 'utf8')) as {
        origin?: unknown
        url?: unknown
        sessionToken?: unknown
      }
      if (
        pairing.origin !== origin ||
        typeof pairing.url !== 'string' ||
        !/^http:\/\/127\.0\.0\.1:\d+$/.test(pairing.url) ||
        typeof pairing.sessionToken !== 'string' ||
        pairing.sessionToken.length < 32
      ) {
        fail(503, 'HELPER_UNAVAILABLE')
        return
      }
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      response.end(JSON.stringify(pairing))
    } catch {
      fail(503, 'HELPER_UNAVAILABLE')
    }
  }
}

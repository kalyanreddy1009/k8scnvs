import { isRecord } from '../core/model'
import { HelperError } from './types'
import type { RenderInput, RenderResult } from './types'

const PAIRING_PATH = '/__kubecanvas/helper-session'
const SESSION_STORAGE_KEY = 'kubecanvas-helper-session-v1'
const MAX_DOCUMENTS = 200
const MAX_DOCUMENT_BYTES = 1024 * 1024
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024
const REQUEST_FAILED_MESSAGE = 'The local rendering helper could not complete the request.'
const REMOTE_CONTENT_MESSAGE = 'Remote dependencies or bases were not downloaded. Provide local vendored content and render again.'

interface HelperPairing {
  origin: string
  url: string
  sessionToken: string
}

let cachedPairing: HelperPairing | undefined

function unavailable(): HelperError {
  return new HelperError(
    'HELPER_UNAVAILABLE',
    'Local rendering helper is unavailable. Start KubeCanvas with the helper enabled.',
    true,
  )
}

function invalidResponse(): HelperError {
  return new HelperError(
    'HELPER_INVALID_RESPONSE',
    'The local rendering helper returned an invalid response.',
    false,
  )
}

function outputTooLarge(): HelperError {
  return new HelperError(
    'HELPER_OUTPUT_TOO_LARGE',
    'The local rendering helper returned too much output.',
    false,
  )
}

function validatePairing(value: unknown): HelperPairing | undefined {
  if (!isRecord(value) || typeof value.origin !== 'string' || typeof value.url !== 'string' ||
    typeof value.sessionToken !== 'string' || value.sessionToken.length < 32 ||
    value.origin !== window.location.origin) return undefined

  try {
    const url = new URL(value.url)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.port === '' ||
      url.username !== '' || url.password !== '' || url.pathname !== '/' ||
      url.search !== '' || url.hash !== '' || url.origin !== value.url) return undefined
  } catch {
    return undefined
  }

  return { origin: value.origin, url: value.url, sessionToken: value.sessionToken }
}

function readStoredPairing(): HelperPairing | undefined {
  try {
    const stored = window.sessionStorage.getItem(SESSION_STORAGE_KEY)
    if (stored === null) return undefined
    const pairing = validatePairing(JSON.parse(stored) as unknown)
    if (!pairing) window.sessionStorage.removeItem(SESSION_STORAGE_KEY)
    return pairing
  } catch {
    try {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY)
    } catch {
      // Storage can be unavailable; module-only pairing remains usable.
    }
    return undefined
  }
}

async function getPairing(): Promise<HelperPairing> {
  if (cachedPairing) return cachedPairing
  const stored = readStoredPairing()
  if (stored) {
    cachedPairing = stored
    return stored
  }

  try {
    const response = await fetch(PAIRING_PATH, { method: 'GET', credentials: 'same-origin' })
    if (!response.ok) throw unavailable()
    const pairing = validatePairing(await response.json() as unknown)
    if (!pairing) throw unavailable()
    cachedPairing = pairing
    try {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(pairing))
    } catch {
      // The in-memory cache is sufficient when browser storage is disabled.
    }
    return pairing
  } catch {
    throw unavailable()
  }
}

function clearPairing(): void {
  cachedPairing = undefined
  try {
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY)
  } catch {
    // The in-memory pairing is still cleared when storage is disabled.
  }
}

export function resetHelperPairingForTests(): void {
  clearPairing()
}

async function postJson(
  pairing: HelperPairing,
  path: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(`${pairing.url}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-KubeCanvas-Session': pairing.sessionToken,
    },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  })
}

function nestedResponseError(body: unknown, status: number, jobId?: string): HelperError {
  let code = 'HELPER_REQUEST_FAILED'
  let retryable = status >= 500 || status === 429
  if (isRecord(body) && (body.status === 'failed' || body.status === 'cancelled') &&
    (jobId === undefined || body.jobId === jobId) && isRecord(body.error)) {
    if (typeof body.error.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(body.error.code)) {
      code = body.error.code
    }
    if (typeof body.error.retryable === 'boolean') retryable = body.error.retryable
  }
  const message = code.includes('REMOTE') || code.includes('NOT_DOWNLOADED')
    ? REMOTE_CONTENT_MESSAGE
    : REQUEST_FAILED_MESSAGE
  return new HelperError(code, message, retryable)
}

async function responseError(response: Response, jobId?: string): Promise<HelperError> {
  try {
    return nestedResponseError(await response.json() as unknown, response.status, jobId)
  } catch {
    // Ignore malformed error bodies so raw response text cannot leak into errors.
    return nestedResponseError(undefined, response.status, jobId)
  }
}

function validDocumentName(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0') ||
    value.includes('\\') || value.startsWith('/') || /^[a-zA-Z]:/.test(value)) return false
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

function validateRenderResult(
  value: unknown,
  jobId: string,
  tool: 'helm' | 'kustomize',
): RenderResult {
  if (!isRecord(value) || value.jobId !== jobId || value.status !== 'complete' ||
    !Array.isArray(value.documents) || !Array.isArray(value.warnings) || !isRecord(value.provenance) ||
    value.provenance.tool !== tool || typeof value.provenance.version !== 'string' ||
    value.provenance.version.length === 0 || value.provenance.rendered !== true) throw invalidResponse()
  if (value.documents.length > MAX_DOCUMENTS) throw outputTooLarge()

  const encoder = new TextEncoder()
  let totalBytes = 0
  const documents = value.documents.map((document) => {
    if (!isRecord(document) || !validDocumentName(document.fileName) || typeof document.source !== 'string') {
      throw invalidResponse()
    }
    const bytes = encoder.encode(document.source).byteLength
    if (bytes > MAX_DOCUMENT_BYTES) throw outputTooLarge()
    totalBytes += bytes
    if (totalBytes > MAX_OUTPUT_BYTES) throw outputTooLarge()
    return { fileName: document.fileName, source: document.source }
  })
  const warnings = value.warnings.map((warning) => {
    if (!isRecord(warning) || typeof warning.code !== 'string' || typeof warning.message !== 'string') {
      throw invalidResponse()
    }
    return { code: warning.code, message: warning.message }
  })

  return {
    jobId,
    status: 'complete',
    documents,
    warnings,
    provenance: { tool, version: value.provenance.version, rendered: true },
  }
}

function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return signal?.aborted === true || (isRecord(error) && error.name === 'AbortError')
}

export async function renderWithHelper(input: RenderInput, signal?: AbortSignal): Promise<RenderResult> {
  const jobId = input.jobId ?? crypto.randomUUID()
  const tool = 'helm' in input ? 'helm' : 'kustomize'
  const operation = tool === 'helm' ? 'helm.render' : 'kustomize.render'
  let pairing: HelperPairing | undefined

  try {
    pairing = await getPairing()
    const envelope = tool === 'helm'
      ? { version: 1, jobId, operation, files: input.files, helm: input.helm }
      : { version: 1, jobId, operation, files: input.files, kustomize: input.kustomize }
    let response: Response
    try {
      response = await postJson(pairing, `/v1/render/${tool}`, envelope, signal)
    } catch (error) {
      if (isAbort(error, signal)) throw error
      clearPairing()
      throw new HelperError('HELPER_REQUEST_FAILED', REQUEST_FAILED_MESSAGE, true)
    }
    if (response.status === 401 || response.status === 403) clearPairing()
    if (!response.ok) throw await responseError(response, jobId)
    const body = await response.json() as unknown
    if (isRecord(body) && (body.status === 'failed' || body.status === 'cancelled')) {
      throw nestedResponseError(body, response.status, jobId)
    }
    return validateRenderResult(body, jobId, tool)
  } catch (error) {
    if (isAbort(error, signal)) {
      if (pairing) {
        try {
          await postJson(pairing, '/v1/jobs/cancel', { version: 1, jobId })
        } catch {
          // Cancellation is best-effort; preserve the caller's AbortError.
        }
      }
      throw new DOMException('Local rendering was cancelled.', 'AbortError')
    }
    if (error instanceof HelperError) throw error
    throw new HelperError('HELPER_REQUEST_FAILED', REQUEST_FAILED_MESSAGE, true)
  }
}

export async function checkHelperHealth(): Promise<void> {
  let pairing: HelperPairing
  try {
    pairing = await getPairing()
  } catch {
    throw unavailable()
  }

  try {
    const response = await postJson(pairing, '/v1/health', { version: 1 })
    if (response.status === 401 || response.status === 403) {
      clearPairing()
      throw unavailable()
    }
    if (!response.ok) throw await responseError(response)
  } catch (error) {
    if (error instanceof HelperError) throw error
    clearPairing()
    throw unavailable()
  }
}

export { HelperError }
export type {
  HelmRenderOptions,
  KustomizeRenderOptions,
  RenderedDocument,
  RenderInput,
  RenderProvenance,
  RenderResult,
  RenderVirtualFile,
  RenderWarning,
} from './types'

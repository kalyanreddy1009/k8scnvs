import { isRecord } from '../core/model'
import { HelperError } from './types'
import type { RenderInput, RenderResult } from './types'

const PAIRING_PATH = '/__kubecanvas/helper-session'
const SESSION_STORAGE_KEY = 'kubecanvas-helper-session-v1'
const MAX_DOCUMENTS = 200
const MAX_DOCUMENT_BYTES = 1024 * 1024
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024
const MAX_PAIRING_OR_ERROR_JSON_BYTES = 64 * 1024
const MAX_RENDER_JSON_BYTES = 9 * 1024 * 1024
const MAX_WARNINGS = 32
const MAX_WARNING_MESSAGE_CHARS = 512
const MAX_DOCUMENT_NAME_CHARS = 1024
const PAIRING_TIMEOUT_MS = 10_000
const RENDER_TIMEOUT_MS = 15_000
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/
const PROVENANCE_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/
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

function timeout(): HelperError {
  return new HelperError('HELPER_TIMEOUT', 'The local rendering helper timed out.', true)
}

function abortError(): DOMException {
  return new DOMException('The helper request was aborted.', 'AbortError')
}

interface Deadline {
  signal: AbortSignal
  expired: () => boolean
  dispose: () => void
}

function createDeadline(milliseconds: number, parent?: AbortSignal): Deadline {
  const controller = new AbortController()
  let expired = false
  const onParentAbort = () => controller.abort()
  if (parent?.aborted) onParentAbort()
  else parent?.addEventListener('abort', onParentAbort, { once: true })
  const timer = setTimeout(() => {
    expired = true
    controller.abort()
  }, milliseconds)
  return {
    signal: controller.signal,
    expired: () => expired,
    dispose: () => {
      clearTimeout(timer)
      parent?.removeEventListener('abort', onParentAbort)
    },
  }
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal, onAbort?: () => void): Promise<T> {
  if (signal.aborted) {
    onAbort?.()
    void promise.catch(() => {
      // The operation was already aborted; consume only its late rejection.
    })
    return Promise.reject(abortError())
  }
  return new Promise<T>((resolve, reject) => {
    const onSignalAbort = () => {
      onAbort?.()
      reject(abortError())
    }
    const cleanup = () => signal.removeEventListener('abort', onSignalAbort)
    signal.addEventListener('abort', onSignalAbort, { once: true })
    void promise.then(
      (value) => {
        cleanup()
        resolve(value)
      },
      (error: unknown) => {
        cleanup()
        reject(error)
      },
    )
  })
}

async function cancelBody(body: ReadableStream<Uint8Array> | null): Promise<void> {
  if (!body) return
  try {
    await body.cancel()
  } catch {
    // The size/abort error takes precedence over a secondary stream cancellation failure.
  }
}

async function readJson(response: Response, maxBytes: number, signal?: AbortSignal): Promise<unknown> {
  const contentLength = response.headers.get('content-length')
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength.trim())) throw invalidResponse()
    if (Number(contentLength.trim()) > maxBytes) {
      await cancelBody(response.body)
      throw outputTooLarge()
    }
  }
  if (!response.body) throw invalidResponse()

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const read = signal
        ? await withAbort(reader.read(), signal, () => {
            void reader.cancel().catch(() => {
              // The caller abort or deadline takes precedence over stream cancellation.
            })
          })
        : await reader.read()
      if (read.done) break
      if (!read.value) continue
      total += read.value.byteLength
      if (total > maxBytes) {
        try {
          await reader.cancel()
        } catch {
          // The output limit takes precedence over a secondary stream cancellation failure.
        }
        throw outputTooLarge()
      }
      chunks.push(read.value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown
  } catch {
    throw invalidResponse()
  }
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

async function getPairing(parentSignal?: AbortSignal): Promise<HelperPairing> {
  if (cachedPairing) return cachedPairing
  const stored = readStoredPairing()
  if (stored) {
    cachedPairing = stored
    return stored
  }

  const deadline = createDeadline(PAIRING_TIMEOUT_MS, parentSignal)
  try {
    const response = await withAbort(fetch(PAIRING_PATH, {
      method: 'GET',
      credentials: 'same-origin',
      signal: deadline.signal,
    }), deadline.signal)
    if (!response.ok) throw unavailable()
    const pairing = validatePairing(await readJson(response, MAX_PAIRING_OR_ERROR_JSON_BYTES, deadline.signal))
    if (!pairing) throw unavailable()
    cachedPairing = pairing
    try {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(pairing))
    } catch {
      // The in-memory cache is sufficient when browser storage is disabled.
    }
    return pairing
  } catch (error) {
    if (deadline.expired()) throw timeout()
    if (isAbort(error, parentSignal)) throw error
    if (error instanceof HelperError && error.code === 'HELPER_OUTPUT_TOO_LARGE') throw error
    throw unavailable()
  } finally {
    deadline.dispose()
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
    if (typeof body.error.code === 'string' && SAFE_CODE.test(body.error.code)) {
      code = body.error.code
    }
    if (typeof body.error.retryable === 'boolean') retryable = body.error.retryable
  }
  const message = code.includes('REMOTE') || code.includes('NOT_DOWNLOADED')
    ? REMOTE_CONTENT_MESSAGE
    : REQUEST_FAILED_MESSAGE
  return new HelperError(code, message, retryable)
}

async function responseError(response: Response, jobId?: string, signal?: AbortSignal): Promise<HelperError> {
  try {
    return nestedResponseError(
      await readJson(response, MAX_PAIRING_OR_ERROR_JSON_BYTES, signal),
      response.status,
      jobId,
    )
  } catch (error) {
    if (error instanceof HelperError && error.code === 'HELPER_INVALID_RESPONSE') {
      // Ignore malformed error bodies so raw response text cannot leak into errors.
      return nestedResponseError(undefined, response.status, jobId)
    }
    throw error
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
    !PROVENANCE_VERSION.test(value.provenance.version) || value.provenance.rendered !== true) throw invalidResponse()
  if (value.documents.length > MAX_DOCUMENTS || value.warnings.length > MAX_WARNINGS) throw outputTooLarge()

  const encoder = new TextEncoder()
  let totalBytes = 0
  const documents = value.documents.map((document) => {
    if (!isRecord(document) || typeof document.fileName !== 'string' || typeof document.source !== 'string') {
      throw invalidResponse()
    }
    if (document.fileName.length > MAX_DOCUMENT_NAME_CHARS) throw outputTooLarge()
    if (!validDocumentName(document.fileName)) throw invalidResponse()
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
    if (warning.message.length > MAX_WARNING_MESSAGE_CHARS) throw outputTooLarge()
    if (!SAFE_CODE.test(warning.code)) throw invalidResponse()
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
    pairing = await getPairing(signal)
    const envelope = tool === 'helm'
      ? { version: 1, jobId, operation, files: input.files, helm: input.helm }
      : { version: 1, jobId, operation, files: input.files, kustomize: input.kustomize }
    const deadline = createDeadline(RENDER_TIMEOUT_MS, signal)
    try {
      const response = await withAbort(
        postJson(pairing, `/v1/render/${tool}`, envelope, deadline.signal),
        deadline.signal,
      )
      if (response.status === 401 || response.status === 403) clearPairing()
      if (!response.ok) throw await responseError(response, jobId, deadline.signal)
      const body = await readJson(response, MAX_RENDER_JSON_BYTES, deadline.signal)
      if (isRecord(body) && (body.status === 'failed' || body.status === 'cancelled')) {
        throw nestedResponseError(body, response.status, jobId)
      }
      return validateRenderResult(body, jobId, tool)
    } catch (error) {
      if (deadline.expired()) throw timeout()
      if (isAbort(error, signal)) throw error
      if (error instanceof HelperError) throw error
      clearPairing()
      throw new HelperError('HELPER_REQUEST_FAILED', REQUEST_FAILED_MESSAGE, true)
    } finally {
      deadline.dispose()
    }
  } catch (error) {
    if (isAbort(error, signal)) {
      if (pairing) {
        const deadline = createDeadline(1_000)
        try {
          await withAbort(
            postJson(pairing, '/v1/jobs/cancel', { version: 1, jobId, operation: 'job.cancel' }, deadline.signal),
            deadline.signal,
          )
        } catch {
          // Cancellation is best-effort; preserve the caller's AbortError.
        } finally {
          deadline.dispose()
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
  } catch (error) {
    if (error instanceof HelperError &&
      (error.code === 'HELPER_TIMEOUT' || error.code === 'HELPER_OUTPUT_TOO_LARGE')) throw error
    throw unavailable()
  }

  const deadline = createDeadline(PAIRING_TIMEOUT_MS)
  try {
    const response = await withAbort(
      postJson(pairing, '/v1/health', { version: 1 }, deadline.signal),
      deadline.signal,
    )
    if (response.status === 401 || response.status === 403) {
      clearPairing()
      throw unavailable()
    }
    if (!response.ok) throw await responseError(response, undefined, deadline.signal)
  } catch (error) {
    if (deadline.expired()) throw timeout()
    if (error instanceof HelperError) throw error
    clearPairing()
    throw unavailable()
  } finally {
    deadline.dispose()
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

import { isRecord } from '../core/model'
import { ClusterError } from './types'
import type {
  ClusterContext,
  ClusterSnapshot,
  ClusterSnapshotInput,
  ClusterWarning,
  ObservedResource,
} from './types'

const PAIRING_PATH = '/__kubecanvas/cluster-session'
const SESSION_STORAGE_KEY = 'kubecanvas-cluster-session-v1'
const MAX_PAIRING_OR_ERROR_JSON_BYTES = 64 * 1024
const MAX_SNAPSHOT_JSON_BYTES = 9 * 1024 * 1024
const MAX_RAW_SOURCE_BYTES = 8 * 1024 * 1024
const MAX_RESOURCES = 500
const MAX_WARNINGS = 32
const MAX_WARNING_MESSAGE_CHARS = 512
const PAIRING_TIMEOUT_MS = 10_000
const SNAPSHOT_TIMEOUT_MS = 15_000
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/
const REQUEST_FAILED_MESSAGE = 'The local cluster helper could not complete the request.'

interface ClusterPairing {
  origin: string
  url: string
  sessionToken: string
}

interface Deadline {
  signal: AbortSignal
  expired: () => boolean
  dispose: () => void
}

class ResponseSizeError extends Error {}

let cachedPairing: ClusterPairing | undefined

function unavailable(): ClusterError {
  return new ClusterError(
    'CLUSTER_UNAVAILABLE',
    'Local cluster helper is unavailable. Start KubeCanvas with the cluster helper enabled.',
    true,
  )
}

function invalidResponse(): ClusterError {
  return new ClusterError(
    'CLUSTER_INVALID_RESPONSE',
    'The local cluster helper returned an invalid response.',
    false,
  )
}

function timeout(): ClusterError {
  return new ClusterError('CLUSTER_TIMEOUT', 'The local cluster helper timed out.', true)
}

function requestFailed(retryable = true): ClusterError {
  return new ClusterError('CLUSTER_REQUEST_FAILED', REQUEST_FAILED_MESSAGE, retryable)
}

function abortError(): DOMException {
  return new DOMException('The cluster request was aborted.', 'AbortError')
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
    // The size or abort error takes precedence over secondary stream cancellation failures.
  }
}

async function readJson(response: Response, maxBytes: number, signal: AbortSignal): Promise<unknown> {
  const contentLength = response.headers.get('content-length')
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength.trim())) throw invalidResponse()
    if (Number(contentLength.trim()) > maxBytes) {
      void cancelBody(response.body)
      throw new ResponseSizeError()
    }
  }
  if (!response.body) throw invalidResponse()

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const read = await withAbort(reader.read(), signal, () => {
        void reader.cancel().catch(() => {
          // The caller abort or deadline takes precedence over stream cancellation.
        })
      })
      if (read.done) break
      if (!read.value) continue
      total += read.value.byteLength
      if (total > maxBytes) {
        void reader.cancel().catch(() => {
          // The output limit takes precedence over a secondary stream cancellation failure.
        })
        throw new ResponseSizeError()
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

function validatePairing(value: unknown): ClusterPairing | undefined {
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

function clearPairing(): void {
  cachedPairing = undefined
  try {
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY)
  } catch {
    // The in-memory pairing is still cleared when storage is disabled.
  }
}

function readStoredPairing(): ClusterPairing | undefined {
  try {
    const stored = window.sessionStorage.getItem(SESSION_STORAGE_KEY)
    if (stored === null) return undefined
    if (stored.length > MAX_PAIRING_OR_ERROR_JSON_BYTES) {
      clearPairing()
      return undefined
    }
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

async function getPairing(parentSignal?: AbortSignal): Promise<ClusterPairing> {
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
    const pairing = validatePairing(await readJson(
      response,
      MAX_PAIRING_OR_ERROR_JSON_BYTES,
      deadline.signal,
    ))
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
    if (isAbort(error, parentSignal)) throw abortError()
    if (error instanceof ResponseSizeError) throw invalidResponse()
    clearPairing()
    throw unavailable()
  } finally {
    deadline.dispose()
  }
}

export function resetClusterPairingForTests(): void {
  clearPairing()
}

function postJson(
  pairing: ClusterPairing,
  path: string,
  body: unknown,
  signal: AbortSignal,
): Promise<Response> {
  return fetch(`${pairing.url}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-KubeCanvas-Session': pairing.sessionToken,
    },
    body: JSON.stringify(body),
    signal,
  })
}

function nestedResponseError(body: unknown, status: number, jobId?: string): ClusterError {
  let code = 'CLUSTER_REQUEST_FAILED'
  let retryable = status >= 500 || status === 429
  if (isRecord(body) && (body.status === 'failed' || body.status === 'cancelled') &&
    (jobId === undefined || body.jobId === jobId) && isRecord(body.error)) {
    if (typeof body.error.code === 'string' && SAFE_CODE.test(body.error.code)) code = body.error.code
    if (typeof body.error.retryable === 'boolean') retryable = body.error.retryable
  }
  return new ClusterError(code, REQUEST_FAILED_MESSAGE, retryable)
}

async function responseError(response: Response, jobId?: string, signal?: AbortSignal): Promise<ClusterError> {
  try {
    if (!signal) return nestedResponseError(undefined, response.status, jobId)
    return nestedResponseError(
      await readJson(response, MAX_PAIRING_OR_ERROR_JSON_BYTES, signal),
      response.status,
      jobId,
    )
  } catch (error) {
    if (error instanceof ResponseSizeError) throw invalidResponse()
    if (error instanceof ClusterError && error.code === 'CLUSTER_INVALID_RESPONSE') {
      // Ignore malformed error bodies so raw response text cannot leak into errors.
      return nestedResponseError(undefined, response.status, jobId)
    }
    throw error
  }
}

function validateContexts(value: unknown): ClusterContext[] {
  if (!isRecord(value) || !Array.isArray(value.contexts)) throw invalidResponse()
  return value.contexts.map((entry) => {
    if (!isRecord(entry) || typeof entry.name !== 'string' || entry.name.length === 0 ||
      typeof entry.cluster !== 'string' || entry.cluster.length === 0 ||
      typeof entry.namespace !== 'string') throw invalidResponse()
    return { name: entry.name, cluster: entry.cluster, namespace: entry.namespace }
  })
}

function validPathSegment(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value !== '.' && value !== '..' &&
    !value.includes('/') && !value.includes('\\') && !value.includes('\0')
}

function validApiVersion(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const parts = value.split('/')
  return (parts.length === 1 || parts.length === 2) && parts.every(validPathSegment)
}

function expectedResourceId(apiVersion: string, kind: string, namespace: string, name: string): string {
  const group = apiVersion.includes('/') ? apiVersion.slice(0, apiVersion.indexOf('/')) : 'core'
  return `${group}/${kind}/${namespace || '<cluster>'}/${name}`
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function validateSnapshot(value: unknown, jobId: string, context: string): ClusterSnapshot {
  if (!isRecord(value) || value.jobId !== jobId || value.status !== 'complete' ||
    !Array.isArray(value.resources) || !Array.isArray(value.warnings) || !isRecord(value.provenance) ||
    value.provenance.context !== context || !nonEmptyString(value.provenance.serverVersion) ||
    !nonEmptyString(value.provenance.observedAt) ||
    !nonEmptyString(value.provenance.collectionStartedAt) ||
    !nonEmptyString(value.provenance.collectionCompletedAt) ||
    value.resources.length > MAX_RESOURCES || value.warnings.length > MAX_WARNINGS) throw invalidResponse()

  const encoder = new TextEncoder()
  let totalRawBytes = 0
  const resources: ObservedResource[] = value.resources.map((entry) => {
    if (!isRecord(entry) || !validApiVersion(entry.apiVersion) || !validPathSegment(entry.kind) ||
      !validPathSegment(entry.name) || typeof entry.namespace !== 'string' ||
      (entry.namespace !== '' && !validPathSegment(entry.namespace)) ||
      !nonEmptyString(entry.id) || !nonEmptyString(entry.uid) ||
      !nonEmptyString(entry.resourceVersion) || typeof entry.generation !== 'number' ||
      !Number.isFinite(entry.generation) || !nonEmptyString(entry.observedAt) ||
      entry.source !== 'cluster' || entry.context !== context || !isRecord(entry.raw) ||
      entry.kind.toLowerCase() === 'secret' || entry.kind.toLowerCase() === 'secretlist' ||
      entry.id !== expectedResourceId(entry.apiVersion, entry.kind, entry.namespace, entry.name)) {
      throw invalidResponse()
    }
    try {
      totalRawBytes += encoder.encode(JSON.stringify(entry.raw)).byteLength
    } catch {
      throw invalidResponse()
    }
    if (totalRawBytes > MAX_RAW_SOURCE_BYTES) throw invalidResponse()
    return {
      id: entry.id,
      apiVersion: entry.apiVersion,
      kind: entry.kind,
      name: entry.name,
      namespace: entry.namespace,
      uid: entry.uid,
      resourceVersion: entry.resourceVersion,
      generation: entry.generation,
      observedAt: entry.observedAt,
      source: 'cluster',
      context: entry.context,
      raw: entry.raw,
    }
  })

  const warnings: ClusterWarning[] = value.warnings.map((warning) => {
    if (!isRecord(warning) || typeof warning.code !== 'string' || !SAFE_CODE.test(warning.code) ||
      typeof warning.message !== 'string' || warning.message.length > MAX_WARNING_MESSAGE_CHARS) {
      throw invalidResponse()
    }
    return { code: warning.code, message: warning.message }
  })

  return {
    jobId,
    status: 'complete',
    resources,
    warnings,
    provenance: {
      context,
      serverVersion: value.provenance.serverVersion,
      observedAt: value.provenance.observedAt,
      collectionStartedAt: value.provenance.collectionStartedAt,
      collectionCompletedAt: value.provenance.collectionCompletedAt,
    },
  }
}

function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return signal?.aborted === true || (isRecord(error) && error.name === 'AbortError')
}

async function bestEffortDisconnect(pairing: ClusterPairing): Promise<void> {
  const deadline = createDeadline(1_000)
  try {
    await withAbort(postJson(pairing, '/v1/cluster/disconnect', {
      version: 1,
      operation: 'cluster.disconnect',
    }, deadline.signal), deadline.signal)
  } catch {
    // Disconnection is best-effort; preserve the caller's AbortError.
  } finally {
    deadline.dispose()
  }
}

export async function snapshotCluster(
  input: ClusterSnapshotInput,
  signal?: AbortSignal,
): Promise<ClusterSnapshot> {
  const jobId = input.jobId ?? crypto.randomUUID()
  let pairing: ClusterPairing | undefined

  try {
    pairing = await getPairing(signal)
    const envelope = {
      version: 1,
      jobId,
      operation: 'cluster.snapshot',
      kubeconfig: input.kubeconfig,
      context: input.context,
      ...(input.namespace !== undefined ? { namespace: input.namespace } : {}),
    }
    const deadline = createDeadline(SNAPSHOT_TIMEOUT_MS, signal)
    try {
      const response = await withAbort(
        postJson(pairing, '/v1/cluster/snapshot', envelope, deadline.signal),
        deadline.signal,
      )
      if (response.status === 401 || response.status === 403) clearPairing()
      if (!response.ok) throw await responseError(response, jobId, deadline.signal)
      const body = await readJson(response, MAX_SNAPSHOT_JSON_BYTES, deadline.signal)
      if (isRecord(body) && (body.status === 'failed' || body.status === 'cancelled')) {
        throw nestedResponseError(body, response.status, jobId)
      }
      return validateSnapshot(body, jobId, input.context)
    } catch (error) {
      if (deadline.expired()) throw timeout()
      if (isAbort(error, signal)) throw abortError()
      if (error instanceof ResponseSizeError) throw invalidResponse()
      if (error instanceof ClusterError) throw error
      clearPairing()
      throw requestFailed()
    } finally {
      deadline.dispose()
    }
  } catch (error) {
    if (isAbort(error, signal)) {
      if (pairing) await bestEffortDisconnect(pairing)
      throw new DOMException('Local cluster snapshot was cancelled.', 'AbortError')
    }
    if (error instanceof ClusterError) throw error
    throw requestFailed()
  }
}

export async function listClusterContexts(kubeconfig: string): Promise<ClusterContext[]> {
  const pairing = await getPairing()
  const deadline = createDeadline(PAIRING_TIMEOUT_MS)
  try {
    const response = await withAbort(postJson(pairing, '/v1/cluster/contexts', {
      version: 1,
      operation: 'cluster.contexts',
      kubeconfig,
    }, deadline.signal), deadline.signal)
    if (response.status === 401 || response.status === 403) clearPairing()
    if (!response.ok) throw await responseError(response, undefined, deadline.signal)
    const body = await readJson(response, MAX_PAIRING_OR_ERROR_JSON_BYTES, deadline.signal)
    if (isRecord(body) && (body.status === 'failed' || body.status === 'cancelled')) {
      throw nestedResponseError(body, response.status)
    }
    return validateContexts(body)
  } catch (error) {
    if (deadline.expired()) throw timeout()
    if (error instanceof ResponseSizeError) throw invalidResponse()
    if (error instanceof ClusterError) throw error
    clearPairing()
    throw requestFailed()
  } finally {
    deadline.dispose()
  }
}

export async function checkClusterHealth(): Promise<void> {
  let pairing: ClusterPairing
  try {
    pairing = await getPairing()
  } catch (error) {
    if (error instanceof ClusterError &&
      (error.code === 'CLUSTER_TIMEOUT' || error.code === 'CLUSTER_INVALID_RESPONSE')) throw error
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
    if (error instanceof ResponseSizeError) throw invalidResponse()
    if (error instanceof ClusterError) throw error
    clearPairing()
    throw unavailable()
  } finally {
    deadline.dispose()
  }
}

export async function disconnectCluster(): Promise<void> {
  const pairing = await getPairing()
  const deadline = createDeadline(PAIRING_TIMEOUT_MS)
  try {
    const response = await withAbort(postJson(pairing, '/v1/cluster/disconnect', {
      version: 1,
      operation: 'cluster.disconnect',
    }, deadline.signal), deadline.signal)
    if (response.status === 401 || response.status === 403) clearPairing()
    if (!response.ok) throw await responseError(response, undefined, deadline.signal)
  } catch (error) {
    if (deadline.expired()) throw timeout()
    if (error instanceof ResponseSizeError) throw invalidResponse()
    if (error instanceof ClusterError) throw error
    throw requestFailed()
  } finally {
    deadline.dispose()
    clearPairing()
  }
}

export { ClusterError }
export type {
  ClusterContext,
  ClusterSnapshot,
  ClusterSnapshotInput,
  ClusterSnapshotProvenance,
  ClusterWarning,
  ObservedResource,
} from './types'

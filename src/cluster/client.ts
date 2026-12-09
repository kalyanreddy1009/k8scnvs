import { isRecord } from '../core/model'
import { ClusterError } from './types'
import type {
  CloudExecPlan,
  CloudExecPreparation,
  ClusterContext,
  ClusterSnapshot,
  ClusterSnapshotInput,
  ClusterWarning,
  ClusterWatchEvent,
  ClusterWatchInput,
  ObservedResource,
} from './types'

const PAIRING_PATH = '/__kubecanvas/cluster-session'
const SESSION_STORAGE_KEY = 'kubecanvas-cluster-session-v1'
const MAX_PAIRING_OR_ERROR_JSON_BYTES = 64 * 1024
const MAX_SNAPSHOT_JSON_BYTES = 9 * 1024 * 1024
const MAX_RAW_SOURCE_BYTES = 8 * 1024 * 1024
export const MAX_RESOURCES = 500
const MAX_WARNINGS = 32
const MAX_WARNING_MESSAGE_CHARS = 512
const MAX_WATCH_EVENT_BYTES = 1024 * 1024
const MAX_WATCH_CONNECTION_BYTES = 9 * 1024 * 1024
const MAX_WATCH_EVENTS = 1024
const MAX_RECONNECT_STATUS_CHARS = 512
const PAIRING_TIMEOUT_MS = 10_000
const SNAPSHOT_TIMEOUT_MS = 15_000
const TELEMETRY_QUERY_TIMEOUT_MS = 8_000
const MAX_TELEMETRY_JSON_BYTES = 1024 * 1024
const AI_COMPLETE_TIMEOUT_MS = 35_000
const MAX_AI_JSON_BYTES = 1024 * 1024
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/
const MAX_UINT64 = '18446744073709551615'
const REQUEST_FAILED_MESSAGE = 'The local cluster helper could not complete the request.'
const READ_RESOURCES = new Map<string, { apiVersion: string; kind: string }>([
  ['v1/pods', { apiVersion: 'v1', kind: 'Pod' }],
  ['v1/services', { apiVersion: 'v1', kind: 'Service' }],
  ['v1/nodes', { apiVersion: 'v1', kind: 'Node' }],
  ['v1/namespaces', { apiVersion: 'v1', kind: 'Namespace' }],
  ['v1/configmaps', { apiVersion: 'v1', kind: 'ConfigMap' }],
  ['v1/persistentvolumeclaims', { apiVersion: 'v1', kind: 'PersistentVolumeClaim' }],
  ['v1/persistentvolumes', { apiVersion: 'v1', kind: 'PersistentVolume' }],
  ['v1/serviceaccounts', { apiVersion: 'v1', kind: 'ServiceAccount' }],
  ['v1/resourcequotas', { apiVersion: 'v1', kind: 'ResourceQuota' }],
  ['v1/limitranges', { apiVersion: 'v1', kind: 'LimitRange' }],
  ['apps/v1/deployments', { apiVersion: 'apps/v1', kind: 'Deployment' }],
  ['apps/v1/replicasets', { apiVersion: 'apps/v1', kind: 'ReplicaSet' }],
  ['apps/v1/statefulsets', { apiVersion: 'apps/v1', kind: 'StatefulSet' }],
  ['apps/v1/daemonsets', { apiVersion: 'apps/v1', kind: 'DaemonSet' }],
  ['apps/v1/jobs', { apiVersion: 'apps/v1', kind: 'Job' }],
  ['batch/v1/jobs', { apiVersion: 'batch/v1', kind: 'Job' }],
  ['batch/v1/cronjobs', { apiVersion: 'batch/v1', kind: 'CronJob' }],
  ['discovery.k8s.io/v1/endpointslices', { apiVersion: 'discovery.k8s.io/v1', kind: 'EndpointSlice' }],
  ['networking.k8s.io/v1/ingresses', { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress' }],
  ['networking.k8s.io/v1/networkpolicies', { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy' }],
  ['storage.k8s.io/v1/storageclasses', { apiVersion: 'storage.k8s.io/v1', kind: 'StorageClass' }],
  ['autoscaling/v2/horizontalpodautoscalers', { apiVersion: 'autoscaling/v2', kind: 'HorizontalPodAutoscaler' }],
  ['scheduling.k8s.io/v1/priorityclasses', { apiVersion: 'scheduling/v1', kind: 'PriorityClass' }],
  ['rbac.authorization.k8s.io/v1/roles', { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'Role' }],
  ['rbac.authorization.k8s.io/v1/rolebindings', { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'RoleBinding' }],
  ['rbac.authorization.k8s.io/v1/clusterroles', { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole' }],
  ['rbac.authorization.k8s.io/v1/clusterrolebindings', {
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind: 'ClusterRoleBinding',
  }],
])

export function clusterResourceGvr(
  resource: Pick<ObservedResource, 'apiVersion' | 'kind'>,
): string | undefined {
  for (const [gvr, allowed] of READ_RESOURCES) {
    if (allowed.apiVersion === resource.apiVersion && allowed.kind === resource.kind) return gvr
  }
  return undefined
}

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

function validEKSExecArgs(args: unknown[]): boolean {
  if (args.length < 4 || args.length > 12 || args.length % 2 !== 0 ||
    args[0] !== 'eks' || args[1] !== 'get-token' || args[2] !== '--cluster-name' ||
    typeof args[3] !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(args[3])) return false
  const seen = new Set<string>()
  for (let index = 4; index < args.length; index += 2) {
    const name = args[index]
    const value = args[index + 1]
    if (typeof name !== 'string' || typeof value !== 'string' || seen.has(name)) return false
    seen.add(name)
    if (name === '--output') {
      if (value !== 'json') return false
    } else if (name === '--region') {
      const parts = value.split('-')
      if (parts.length < 3 || parts.length > 4 || !/^[a-z]{2}$/.test(parts[0]!) ||
        !parts.slice(1, -1).every((part) => /^[a-z]+$/.test(part)) || !/^\d$/.test(parts.at(-1)!)) return false
    } else if (name === '--role-arn') {
      if (value.length > 1024 || !/^arn:(aws|aws-us-gov|aws-cn|aws-iso|aws-iso-b):iam::\d{12}:role\/[A-Za-z0-9+=,.@_/-]+$/.test(value)) return false
    } else return false
  }
  return true
}

function validCloudExecServer(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048 || hasControlCharacters(value)) return false
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' && parsed.host.length > 0 && parsed.username === '' && parsed.password === '' &&
      parsed.search === '' && parsed.hash === '' &&
      (value === parsed.href || (parsed.pathname === '/' && value === parsed.href.slice(0, -1)))
  } catch {
    return false
  }
}

function validateCloudExecPreparation(value: unknown): CloudExecPreparation {
  if (!isRecord(value) || !onlyFields(value, ['contexts', 'plans']) || !Array.isArray(value.plans)) throw invalidResponse()
  const contexts = validateContexts(value)
  const contextNames = new Set(contexts.map((context) => context.name))
  const seen = new Set<string>()
  const plans = value.plans.map((entry): CloudExecPlan => {
    if (!isRecord(entry) || !onlyFields(entry, ['provider', 'context', 'server', 'resolvedCommand', 'args']) ||
      (entry.provider !== 'gke' && entry.provider !== 'eks') ||
      typeof entry.context !== 'string' || entry.context.length === 0 || entry.context.length > 256 || !contextNames.has(entry.context) || seen.has(entry.context) ||
      !validCloudExecServer(entry.server) ||
      typeof entry.resolvedCommand !== 'string' || entry.resolvedCommand.length === 0 || entry.resolvedCommand.length > 1024 || hasControlCharacters(entry.resolvedCommand) ||
      !Array.isArray(entry.args) || entry.args.length > 16 || (entry.provider === 'gke' && (entry.args.length !== 1 || entry.args[0] !== '--use_application_default_credentials')) || (entry.provider === 'eks' && !validEKSExecArgs(entry.args))) {
      throw invalidResponse()
    }
    const args = entry.args.map((argument) => {
      if (typeof argument !== 'string' || argument.length > 1024 || hasControlCharacters(argument)) throw invalidResponse()
      return argument
    })
    seen.add(entry.context)
    return { provider: entry.provider, context: entry.context, server: entry.server, resolvedCommand: entry.resolvedCommand, args }
  })
  return { contexts, plans }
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

function validResourceVersion(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value) &&
    (value.length < MAX_UINT64.length ||
      (value.length === MAX_UINT64.length && value <= MAX_UINT64))
}

function validateResourceVersions(value: unknown): Record<string, string> {
  if (!isRecord(value)) throw invalidResponse()
  const resourceVersions: Record<string, string> = {}
  for (const [gvr, resourceVersion] of Object.entries(value)) {
    if (!READ_RESOURCES.has(gvr) || !validResourceVersion(resourceVersion)) throw invalidResponse()
    resourceVersions[gvr] = resourceVersion
  }
  return resourceVersions
}

function validateObservedResource(
  entry: unknown,
  context: string,
  expectedType?: { apiVersion: string; kind: string },
): ObservedResource {
  if (!isRecord(entry) || !validApiVersion(entry.apiVersion) || !validPathSegment(entry.kind) ||
    !validPathSegment(entry.name) || typeof entry.namespace !== 'string' ||
    (entry.namespace !== '' && !validPathSegment(entry.namespace)) ||
    !nonEmptyString(entry.id) || !nonEmptyString(entry.uid) ||
    !validResourceVersion(entry.resourceVersion) || typeof entry.generation !== 'number' ||
    !Number.isFinite(entry.generation) || !nonEmptyString(entry.observedAt) ||
    entry.source !== 'cluster' || entry.context !== context || !isRecord(entry.raw) ||
    entry.kind.toLowerCase() === 'secret' || entry.kind.toLowerCase() === 'secretlist' ||
    entry.id !== expectedResourceId(entry.apiVersion, entry.kind, entry.namespace, entry.name) ||
    (expectedType !== undefined &&
      (entry.apiVersion !== expectedType.apiVersion || entry.kind !== expectedType.kind))) {
    throw invalidResponse()
  }
  const metadata = entry.raw.metadata
  if (entry.raw.apiVersion !== entry.apiVersion || entry.raw.kind !== entry.kind ||
    !isRecord(metadata) || metadata.name !== entry.name ||
    (metadata.namespace !== undefined && typeof metadata.namespace !== 'string') ||
    (metadata.namespace ?? '') !== entry.namespace) throw invalidResponse()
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
}

function validateObservedResources(
  value: unknown,
  context: string,
  expectedType?: { apiVersion: string; kind: string },
  options: { identities?: Set<string>; rawBytes?: number } = {},
): { resources: ObservedResource[]; rawBytes: number } {
  if (!Array.isArray(value) || value.length > MAX_RESOURCES) throw invalidResponse()
  const encoder = new TextEncoder()
  let totalRawBytes = options.rawBytes ?? 0
  const resources = value.map((entry) => {
    const resource = validateObservedResource(entry, context, expectedType)
    if (options.identities?.has(resource.id)) throw invalidResponse()
    options.identities?.add(resource.id)
    try {
      totalRawBytes += encoder.encode(JSON.stringify(resource.raw)).byteLength
    } catch {
      throw invalidResponse()
    }
    if (totalRawBytes > MAX_RAW_SOURCE_BYTES) throw invalidResponse()
    return resource
  })
  return { resources, rawBytes: totalRawBytes }
}

function validateSnapshot(value: unknown, jobId: string, context: string): ClusterSnapshot {
  if (!isRecord(value) || value.jobId !== jobId || value.status !== 'complete' ||
    !Array.isArray(value.warnings) || !isRecord(value.provenance) ||
    value.provenance.context !== context || !nonEmptyString(value.provenance.serverVersion) ||
    !nonEmptyString(value.provenance.observedAt) ||
    !nonEmptyString(value.provenance.collectionStartedAt) ||
    !nonEmptyString(value.provenance.collectionCompletedAt) ||
    value.warnings.length > MAX_WARNINGS) throw invalidResponse()

  const { resources } = validateObservedResources(value.resources, context, undefined, { identities: new Set<string>() })
  const resourceVersions = validateResourceVersions(value.provenance.resourceVersions)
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
      resourceVersions,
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

export async function requestTelemetry(
  operation: 'telemetry.providers' | 'telemetry.query',
  envelope: Record<string, unknown>,
  parentSignal?: AbortSignal,
): Promise<unknown> {
  if (operation !== 'telemetry.providers' && operation !== 'telemetry.query') throw requestFailed(false)
  const isQuery = operation === 'telemetry.query'
  const jobId = isQuery && typeof envelope.jobId === 'string' ? envelope.jobId : undefined
  let pairing: ClusterPairing | undefined

  try {
    pairing = await getPairing(parentSignal)
    const deadline = createDeadline(isQuery ? TELEMETRY_QUERY_TIMEOUT_MS : PAIRING_TIMEOUT_MS, parentSignal)
    try {
      const response = await withAbort(postJson(
        pairing,
        isQuery ? '/v1/telemetry/query' : '/v1/telemetry/providers',
        envelope,
        deadline.signal,
      ), deadline.signal)
      if (response.status === 401 || response.status === 403) clearPairing()
      if (!response.ok) throw await responseError(response, jobId, deadline.signal)
      const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
      if (contentType !== 'application/json') {
        void cancelBody(response.body)
        throw invalidResponse()
      }
      const body = await readJson(response, MAX_TELEMETRY_JSON_BYTES, deadline.signal)
      if (isRecord(body) && (body.status === 'failed' || body.status === 'cancelled')) {
        throw nestedResponseError(body, response.status, jobId)
      }
      return body
    } catch (error) {
      if (deadline.expired()) throw timeout()
      if (isAbort(error, parentSignal)) throw abortError()
      if (error instanceof ResponseSizeError) throw invalidResponse()
      if (error instanceof ClusterError) throw error
      clearPairing()
      throw requestFailed()
    } finally {
      deadline.dispose()
    }
  } catch (error) {
    if (isAbort(error, parentSignal)) {
      if (isQuery && pairing) await bestEffortDisconnect(pairing)
      throw new DOMException(
        isQuery ? 'Local telemetry query was cancelled.' : 'Local telemetry provider discovery was cancelled.',
        'AbortError',
      )
    }
    if (error instanceof ClusterError) throw error
    clearPairing()
    throw requestFailed()
  }
}

export async function requestAI(
  operation: 'ai.status' | 'ai.complete',
  envelope: Record<string, unknown>,
  parentSignal?: AbortSignal,
): Promise<unknown> {
  if (operation !== 'ai.status' && operation !== 'ai.complete') throw requestFailed(false)
  const isComplete = operation === 'ai.complete'
  const jobId = isComplete && typeof envelope.jobId === 'string' ? envelope.jobId : undefined
  let pairing: ClusterPairing | undefined

  try {
    if (parentSignal?.aborted) throw abortError()
    pairing = await getPairing(parentSignal)
    const deadline = createDeadline(isComplete ? AI_COMPLETE_TIMEOUT_MS : PAIRING_TIMEOUT_MS, parentSignal)
    try {
      if (deadline.signal.aborted) throw abortError()
      const response = await withAbort(postJson(
        pairing,
        isComplete ? '/v1/ai/complete' : '/v1/ai/status',
        envelope,
        deadline.signal,
      ), deadline.signal)
      if (response.status === 401 || response.status === 403) clearPairing()
      if (!response.ok) throw await responseError(response, jobId, deadline.signal)
      const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
      if (contentType !== 'application/json') {
        void cancelBody(response.body)
        throw invalidResponse()
      }
      const body = await readJson(response, MAX_AI_JSON_BYTES, deadline.signal)
      if (isRecord(body) && (body.status === 'failed' || body.status === 'cancelled')) {
        throw nestedResponseError(body, response.status, jobId)
      }
      return body
    } catch (error) {
      if (deadline.expired()) throw timeout()
      if (isAbort(error, parentSignal)) throw abortError()
      if (error instanceof ResponseSizeError) throw invalidResponse()
      if (error instanceof ClusterError) throw error
      clearPairing()
      throw requestFailed()
    } finally {
      deadline.dispose()
    }
  } catch (error) {
    if (isAbort(error, parentSignal)) {
      throw new DOMException(
        isComplete ? 'Local AI completion was cancelled.' : 'Local AI status was cancelled.',
        'AbortError',
      )
    }
    if (error instanceof ClusterError) throw error
    clearPairing()
    throw requestFailed()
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
      ...(input.cloudExecConfirmation !== undefined ? { cloudExecConfirmation: input.cloudExecConfirmation } : {}),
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

function onlyFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
  return Object.keys(value).every((key) => fields.includes(key))
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 31 || (code >= 127 && code <= 159)) return true
  }
  return false
}

interface RelistProgress {
  gvr: string
  resourceVersion: string
  nextChunk: number
  resourceCount: number
  rawBytes: number
  identities: Set<string>
}

interface WatchStreamState {
  relist?: RelistProgress
  resourceVersions: Map<string, string>
}

function lastGoodResourceVersion(streamState: WatchStreamState, gvr: string): string {
  return streamState.resourceVersions.get(gvr) ?? '0'
}

function advanceResourceVersion(streamState: WatchStreamState, gvr: string, candidate: string): void {
  const current = lastGoodResourceVersion(streamState, gvr)
  if (current === '0' || candidate.length > current.length ||
    (candidate.length === current.length && candidate > current)) {
    streamState.resourceVersions.set(gvr, candidate)
  }
}

function validateWatchEvent(
  value: unknown,
  jobId: string,
  context: string,
  sensitiveValues: readonly string[],
  streamState: WatchStreamState,
): ClusterWatchEvent {
  if (!isRecord(value) || value.jobId !== jobId || !nonEmptyString(value.observedAt) ||
    typeof value.type !== 'string') throw invalidResponse()
  const commonFields = ['jobId', 'type', 'observedAt', 'gvr', 'resourceVersion'] as const

  if (value.type === 'ERROR') {
    if (!onlyFields(value, [...commonFields, 'error']) || !isRecord(value.error) ||
      !onlyFields(value.error, ['code', 'message', 'retryable']) ||
      typeof value.error.code !== 'string' || typeof value.error.message !== 'string' ||
      typeof value.error.retryable !== 'boolean' ||
      (value.gvr !== undefined && (typeof value.gvr !== 'string' || !READ_RESOURCES.has(value.gvr))) ||
      (value.resourceVersion !== undefined && !validResourceVersion(value.resourceVersion))) {
      throw invalidResponse()
    }
    throw nestedResponseError({ status: 'failed', jobId, error: value.error }, 200, jobId)
  }

  if (typeof value.gvr !== 'string' || !validResourceVersion(value.resourceVersion)) {
    throw invalidResponse()
  }
  const expectedType = READ_RESOURCES.get(value.gvr)
  if (!expectedType || (streamState.relist && value.type !== 'RELIST')) throw invalidResponse()

  switch (value.type) {
    case 'ADDED':
    case 'MODIFIED':
    case 'DELETED': {
      if (!onlyFields(value, [...commonFields, 'resource'])) throw invalidResponse()
      const resource = validateObservedResources([value.resource], context, expectedType).resources[0]
      if (resource.resourceVersion !== value.resourceVersion) throw invalidResponse()
      if (value.type !== 'ADDED' || lastGoodResourceVersion(streamState, value.gvr) !== '0') {
        advanceResourceVersion(streamState, value.gvr, value.resourceVersion)
      }
      return {
        jobId,
        type: value.type,
        observedAt: value.observedAt,
        gvr: value.gvr,
        resourceVersion: value.resourceVersion,
        resource,
      }
    }
    case 'BOOKMARK': {
      if (!onlyFields(value, commonFields)) throw invalidResponse()
      advanceResourceVersion(streamState, value.gvr, value.resourceVersion)
      return {
        jobId,
        type: value.type,
        observedAt: value.observedAt,
        gvr: value.gvr,
        resourceVersion: value.resourceVersion,
      }
    }
    case 'RELIST': {
      if (!onlyFields(value, [...commonFields, 'resources', 'chunk', 'complete']) ||
        typeof value.chunk !== 'number' || !Number.isSafeInteger(value.chunk) || value.chunk < 1 ||
        typeof value.complete !== 'boolean') throw invalidResponse()
      const chunk = value.chunk
      const complete = value.complete
      const previous = streamState.relist
      if (previous) {
        if (previous.gvr !== value.gvr || previous.resourceVersion !== value.resourceVersion ||
          previous.nextChunk !== chunk) throw invalidResponse()
      } else if (chunk !== 1) throw invalidResponse()
      const identities = previous?.identities ?? new Set<string>()
      const validated = validateObservedResources(value.resources, context, expectedType, {
        identities,
        rawBytes: previous?.rawBytes,
      })
      const resourceCount = (previous?.resourceCount ?? 0) + validated.resources.length
      if (resourceCount > MAX_RESOURCES) throw invalidResponse()
      streamState.relist = complete ? undefined : {
        gvr: value.gvr,
        resourceVersion: value.resourceVersion,
        nextChunk: chunk + 1,
        resourceCount,
        rawBytes: validated.rawBytes,
        identities,
      }
      if (complete) advanceResourceVersion(streamState, value.gvr, value.resourceVersion)
      return {
        jobId,
        type: value.type,
        observedAt: value.observedAt,
        gvr: value.gvr,
        resourceVersion: value.resourceVersion,
        chunk,
        complete,
        resources: validated.resources,
      }
    }
    case 'RECONNECT': {
      if (!onlyFields(value, [...commonFields, 'status']) || !nonEmptyString(value.status)) {
        throw invalidResponse()
      }
      const status = value.status
      if (status.length > MAX_RECONNECT_STATUS_CHARS || hasControlCharacters(status) ||
        value.resourceVersion !== lastGoodResourceVersion(streamState, value.gvr) ||
        sensitiveValues.some((secret) => secret.length > 0 && status.includes(secret))) throw invalidResponse()
      return {
        jobId,
        type: value.type,
        observedAt: value.observedAt,
        gvr: value.gvr,
        resourceVersion: value.resourceVersion,
        status,
      }
    }
    default:
      throw invalidResponse()
  }
}

function decodeWatchRecord(parts: Uint8Array[], byteLength: number): unknown {
  if (byteLength === 0) throw invalidResponse()
  const bytes = new Uint8Array(byteLength)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.byteLength
  }
  const contentLength = bytes[bytes.length - 1] === 13 ? bytes.length - 1 : bytes.length
  if (contentLength === 0) throw invalidResponse()
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, contentLength))) as unknown
  } catch {
    throw invalidResponse()
  }
}

async function readWatchEvents(
  response: Response,
  signal: AbortSignal,
  onEvent: (event: ClusterWatchEvent) => void,
  jobId: string,
  context: string,
  initialResourceVersions: Record<string, string>,
  sensitiveValues: readonly string[],
): Promise<void> {
  const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (contentType !== 'application/x-ndjson') {
    void cancelBody(response.body)
    throw invalidResponse()
  }
  const contentLength = response.headers.get('content-length')
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength.trim())) {
      void cancelBody(response.body)
      throw invalidResponse()
    }
    if (Number(contentLength.trim()) > MAX_WATCH_CONNECTION_BYTES) {
      void cancelBody(response.body)
      throw new ResponseSizeError()
    }
  }
  if (!response.body) throw invalidResponse()

  const reader = response.body.getReader()
  const cancelReader = () => {
    void reader.cancel().catch(() => {
      // The protocol, size, or abort error takes precedence over stream cancellation.
    })
  }
  let parts: Uint8Array[] = []
  let recordBytes = 0
  let totalBytes = 0
  let eventCount = 0
  const streamState: WatchStreamState = {
    resourceVersions: new Map(Object.entries(initialResourceVersions)),
  }

  const emitRecord = () => {
    eventCount += 1
    if (eventCount > MAX_WATCH_EVENTS) throw new ResponseSizeError()
    const body = decodeWatchRecord(parts, recordBytes)
    parts = []
    recordBytes = 0
    onEvent(validateWatchEvent(body, jobId, context, sensitiveValues, streamState))
    if (signal.aborted) throw abortError()
  }

  try {
    while (true) {
      const read = await withAbort(reader.read(), signal, cancelReader)
      if (read.done) break
      if (!read.value) continue
      totalBytes += read.value.byteLength
      if (totalBytes > MAX_WATCH_CONNECTION_BYTES) throw new ResponseSizeError()
      let start = 0
      for (let index = 0; index < read.value.byteLength; index += 1) {
        if (read.value[index] !== 10) continue
        const part = read.value.subarray(start, index)
        recordBytes += part.byteLength
        if (recordBytes + 1 > MAX_WATCH_EVENT_BYTES) throw new ResponseSizeError()
        if (part.byteLength > 0) parts.push(part)
        emitRecord()
        start = index + 1
      }
      const tail = read.value.subarray(start)
      recordBytes += tail.byteLength
      if (recordBytes + 1 > MAX_WATCH_EVENT_BYTES) throw new ResponseSizeError()
      if (tail.byteLength > 0) parts.push(tail)
    }
    if (recordBytes > 0 || parts.length > 0 || streamState.relist) throw invalidResponse()
    if (signal.aborted) throw abortError()
  } catch (error) {
    cancelReader()
    throw error
  } finally {
    reader.releaseLock()
  }
}

export async function watchCluster(
  input: ClusterWatchInput,
  onEvent: (event: ClusterWatchEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const jobId = input.jobId ?? crypto.randomUUID()
  let pairing: ClusterPairing | undefined
  const controller = new AbortController()
  const onParentAbort = () => controller.abort()
  if (signal?.aborted) onParentAbort()
  else signal?.addEventListener('abort', onParentAbort, { once: true })

  try {
    const resourceVersions = validateResourceVersions(input.resourceVersions)
    pairing = await getPairing(signal)
    const response = await withAbort(postJson(pairing, '/v1/cluster/watch', {
      version: 1,
      jobId,
      operation: 'cluster.watch',
      kubeconfig: input.kubeconfig,
      context: input.context,
      ...(input.namespace !== undefined ? { namespace: input.namespace } : {}),
      resourceVersions,
      ...(input.cloudExecConfirmation !== undefined ? { cloudExecConfirmation: input.cloudExecConfirmation } : {}),
    }, controller.signal), controller.signal)
    if (response.status === 401 || response.status === 403) clearPairing()
    if (!response.ok) throw await responseError(response, jobId, controller.signal)
    await readWatchEvents(
      response,
      controller.signal,
      onEvent,
      jobId,
      input.context,
      resourceVersions,
      [input.kubeconfig, pairing.sessionToken],
    )
  } catch (error) {
    if (signal?.aborted === true || (controller.signal.aborted && isAbort(error))) {
      if (pairing) await bestEffortDisconnect(pairing)
      throw new DOMException('Local cluster watch was cancelled.', 'AbortError')
    }
    if (error instanceof ResponseSizeError) throw invalidResponse()
    if (error instanceof ClusterError) throw error
    clearPairing()
    throw requestFailed()
  } finally {
    signal?.removeEventListener('abort', onParentAbort)
  }
}

export async function prepareCloudExec(kubeconfig: string, context?: string): Promise<CloudExecPreparation> {
  const pairing = await getPairing()
  const deadline = createDeadline(PAIRING_TIMEOUT_MS)
  try {
    const response = await withAbort(postJson(pairing, '/v1/cluster/exec/prepare', {
      version: 1,
      kubeconfig,
      ...(context !== undefined ? { context } : {}),
    }, deadline.signal), deadline.signal)
    if (response.status === 401 || response.status === 403) clearPairing()
    if (!response.ok) throw await responseError(response, undefined, deadline.signal)
    const body = await readJson(response, MAX_PAIRING_OR_ERROR_JSON_BYTES, deadline.signal)
    if (isRecord(body) && (body.status === 'failed' || body.status === 'cancelled')) {
      throw nestedResponseError(body, response.status)
    }
    return validateCloudExecPreparation(body)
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
  ClusterWatchBookmarkEvent,
  ClusterWatchErrorEvent,
  ClusterWatchEvent,
  ClusterWatchInput,
  ClusterWatchReconnectEvent,
  ClusterWatchRelistEvent,
  ClusterWatchResourceEvent,
  ObservedResource,
} from './types'

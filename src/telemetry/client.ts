// SPDX-License-Identifier: AGPL-3.0-only
import { isRecord } from '../core/model'
import { ClusterError, requestTelemetry } from '../cluster/client'
import type {
  TelemetryPoint,
  TelemetryProvider,
  TelemetryProviderId,
  TelemetryProvenance,
  TelemetryQueryInput,
  TelemetryQueryResult,
  TelemetrySeries,
  TelemetryWarning,
} from './types'

const PROVIDERS = new Set<TelemetryProviderId>(['prometheus', 'opentelemetry'])
const LABELS = new Set([
  'source', 'destination', 'namespace', 'service', 'code', 'status', 'method', 'le', 'quantile',
])
const SENSITIVE_CONTENT = /token|secret|password|credential|authorization|kubeconfig/i
const METRIC_NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/
const NUMERIC_STRING = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
const DECIMAL_SECONDS = /^-?\d+(?:\.\d+)?$/
const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:[Zz]|([+-])(\d{2}):(\d{2}))$/
const NANOSECONDS_PER_SECOND = 1_000_000_000n
const MIN_DATE_MILLISECONDS = -8_640_000_000_000_000n
const MAX_DATE_MILLISECONDS = 8_640_000_000_000_000n
const SPECIAL_VALUES = new Set(['NaN', 'Inf', '+Inf', '-Inf'])
const MAX_SERIES = 32
const MAX_POINTS_PER_SERIES = 120
const MAX_TOTAL_POINTS = 1000
const MAX_WARNINGS = 8

interface NormalizedTime {
  text: string
  nanoseconds: bigint
}

function invalidResponse(): ClusterError {
  return new ClusterError(
    'CLUSTER_INVALID_RESPONSE',
    'The local cluster helper returned an invalid response.',
    false,
  )
}

function invalidRequest(): ClusterError {
  return new ClusterError('TELEMETRY_INVALID_REQUEST', 'The telemetry request is invalid.', false)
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

function safeContent(value: string): boolean {
  return !hasControlCharacters(value) && !SENSITIVE_CONTENT.test(value)
}

function validCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(0, 0, 0, 0)
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function parseRfc3339(value: unknown): NormalizedTime {
  if (typeof value !== 'string') throw invalidResponse()
  const match = RFC3339.exec(value)
  if (!match || !validCalendarDate(Number(match[1]), Number(match[2]), Number(match[3])) ||
    Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59 ||
    (match[9] !== undefined && (Number(match[9]) > 23 || Number(match[10]) > 59))) {
    throw invalidResponse()
  }
  const whole = new Date(0)
  whole.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  whole.setUTCHours(Number(match[4]), Number(match[5]), Number(match[6]), 0)
  const localSeconds = BigInt(whole.getTime() / 1000)
  const offsetSeconds = match[9] === undefined ? 0 :
    (Number(match[9]) * 60 + Number(match[10])) * 60 * (match[8] === '+' ? 1 : -1)
  const fraction = BigInt(`${match[7] ?? ''}`.padEnd(9, '0') || '0')
  return {
    text: value,
    nanoseconds: (localSeconds - BigInt(offsetSeconds)) * NANOSECONDS_PER_SECOND + fraction,
  }
}

function isoFromNanoseconds(nanoseconds: bigint): string {
  let seconds = nanoseconds / NANOSECONDS_PER_SECOND
  let fraction = nanoseconds % NANOSECONDS_PER_SECOND
  if (fraction < 0) {
    seconds -= 1n
    fraction += NANOSECONDS_PER_SECOND
  }
  const milliseconds = seconds * 1000n
  if (milliseconds < MIN_DATE_MILLISECONDS || milliseconds > MAX_DATE_MILLISECONDS) throw invalidResponse()
  const date = new Date(Number(milliseconds))
  if (Number.isNaN(date.getTime())) throw invalidResponse()
  const iso = date.toISOString()
  if (!/^\d{4}-/.test(iso)) throw invalidResponse()
  if (fraction === 0n) return iso
  const digits = fraction.toString().padStart(9, '0').replace(/0+$/, '')
  return `${iso.slice(0, 19)}.${digits}Z`
}

function parseNumericTime(value: number | string): NormalizedTime {
  if (typeof value === 'number' && !Number.isFinite(value)) throw invalidResponse()
  // Plain decimal seconds avoid exponent ambiguity; strings are required for precision beyond a JS number.
  const decimal = String(value)
  if (!DECIMAL_SECONDS.test(decimal)) throw invalidResponse()
  const negative = decimal.startsWith('-')
  const [whole, fractionalDigits = ''] = (negative ? decimal.slice(1) : decimal).split('.')
  if (fractionalDigits.length > 9) throw invalidResponse()
  const magnitude = BigInt(whole) * NANOSECONDS_PER_SECOND +
    BigInt(fractionalDigits.padEnd(9, '0') || '0')
  const nanoseconds = negative ? -magnitude : magnitude
  return { text: isoFromNanoseconds(nanoseconds), nanoseconds }
}

function parsePointTime(value: unknown): NormalizedTime {
  if (typeof value === 'number' || (typeof value === 'string' && DECIMAL_SECONDS.test(value))) {
    return parseNumericTime(value)
  }
  return parseRfc3339(value)
}

function validateProviders(value: unknown): TelemetryProvider[] {
  if (!isRecord(value) || !onlyFields(value, ['providers']) || !Array.isArray(value.providers)) {
    throw invalidResponse()
  }
  return value.providers.map((provider) => {
    if (!isRecord(provider) || !onlyFields(provider, ['id', 'destination']) ||
      (provider.id !== 'prometheus' && provider.id !== 'opentelemetry') ||
      typeof provider.destination !== 'string' || provider.destination.length === 0 ||
      !safeContent(provider.destination)) {
      throw invalidResponse()
    }
    return { id: provider.id, destination: provider.destination }
  })
}

function validateProvenance(
  value: unknown,
  input: Required<TelemetryQueryInput>,
): { provenance: TelemetryProvenance; start: bigint; end: bigint } {
  if (!isRecord(value) || !onlyFields(value, ['queriedAt', 'start', 'end', 'stepSeconds'])) {
    throw invalidResponse()
  }
  const queriedAt = parseRfc3339(value.queriedAt)
  const start = parseRfc3339(value.start)
  const end = parseRfc3339(value.end)
  const expectedStep = input.rangeSeconds === 0 ? 0 : input.stepSeconds || 15
  if (value.stepSeconds !== expectedStep || !Number.isInteger(value.stepSeconds)) throw invalidResponse()
  if (input.rangeSeconds === 0) {
    if (start.nanoseconds !== end.nanoseconds) throw invalidResponse()
  } else if (end.nanoseconds - start.nanoseconds !== BigInt(input.rangeSeconds) * NANOSECONDS_PER_SECOND) {
    throw invalidResponse()
  }
  return {
    provenance: {
      queriedAt: queriedAt.text,
      start: start.text,
      end: end.text,
      stepSeconds: expectedStep,
    },
    start: start.nanoseconds,
    end: end.nanoseconds,
  }
}

function validateWarnings(value: unknown): TelemetryWarning[] {
  if (!Array.isArray(value) || value.length > MAX_WARNINGS) throw invalidResponse()
  return value.map((warning) => {
    if (!isRecord(warning) || !onlyFields(warning, ['code', 'message']) ||
      typeof warning.code !== 'string' || warning.code.length === 0 || !safeContent(warning.code) ||
      typeof warning.message !== 'string' || !safeContent(warning.message)) {
      throw invalidResponse()
    }
    return { code: warning.code, message: warning.message }
  })
}

function validatePointValue(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128 ||
    !safeContent(value) || (!SPECIAL_VALUES.has(value) && !NUMERIC_STRING.test(value))) {
    throw invalidResponse()
  }
  return value
}

function validateSeries(
  value: unknown,
  input: Required<TelemetryQueryInput>,
  start: bigint,
  end: bigint,
): TelemetrySeries[] {
  if (!Array.isArray(value) || value.length > MAX_SERIES) throw invalidResponse()
  let totalPoints = 0
  return value.map((series) => {
    if (!isRecord(series) || !onlyFields(series, ['metric', 'labels', 'values']) ||
      typeof series.metric !== 'string' || series.metric.length > 256 ||
      (series.metric !== '' && !METRIC_NAME.test(series.metric)) || !safeContent(series.metric) ||
      !isRecord(series.labels) || !Array.isArray(series.values) ||
      series.values.length > MAX_POINTS_PER_SERIES) {
      throw invalidResponse()
    }
    totalPoints += series.values.length
    if (totalPoints > MAX_TOTAL_POINTS) throw invalidResponse()
    if (input.rangeSeconds === 0 && series.values.length !== 1) throw invalidResponse()

    const labels: Record<string, string> = {}
    for (const [key, labelValue] of Object.entries(series.labels)) {
      if (!LABELS.has(key) || typeof labelValue !== 'string' || labelValue.length > 128 ||
        !safeContent(labelValue)) {
        throw invalidResponse()
      }
      labels[key] = labelValue
    }

    let previous: bigint | undefined
    const values: TelemetryPoint[] = series.values.map((point) => {
      if (!isRecord(point) || !onlyFields(point, ['timestamp', 'value'])) throw invalidResponse()
      const timestamp = parsePointTime(point.timestamp)
      if (input.rangeSeconds === 0) {
        if (timestamp.nanoseconds !== end) throw invalidResponse()
      } else if (timestamp.nanoseconds < start || timestamp.nanoseconds > end ||
        (previous !== undefined && timestamp.nanoseconds <= previous)) {
        throw invalidResponse()
      }
      previous = timestamp.nanoseconds
      return { timestamp: timestamp.text, value: validatePointValue(point.value) }
    })
    return { metric: series.metric, labels, values }
  })
}

function validateQueryResult(
  value: unknown,
  input: Required<TelemetryQueryInput>,
): TelemetryQueryResult {
  if (!isRecord(value) ||
    !onlyFields(value, ['jobId', 'status', 'provider', 'resultType', 'series', 'warnings', 'provenance']) ||
    value.jobId !== input.jobId || value.provider !== input.provider ||
    (value.status !== 'complete' && value.status !== 'partial') ||
    value.resultType !== (input.rangeSeconds === 0 ? 'vector' : 'matrix')) {
    throw invalidResponse()
  }
  const { provenance, start, end } = validateProvenance(value.provenance, input)
  return {
    jobId: input.jobId,
    status: value.status,
    provider: input.provider,
    resultType: input.rangeSeconds === 0 ? 'vector' : 'matrix',
    series: validateSeries(value.series, input, start, end),
    warnings: validateWarnings(value.warnings),
    provenance,
  }
}

function validateInput(input: TelemetryQueryInput): Required<TelemetryQueryInput> {
  if (!isRecord(input) || !PROVIDERS.has(input.provider) || typeof input.query !== 'string' ||
    input.query.trim().length === 0 || input.query.length > 512 || !safeContent(input.query) ||
    !Number.isInteger(input.rangeSeconds) || !Number.isInteger(input.stepSeconds)) {
    throw invalidRequest()
  }
  const instant = input.rangeSeconds === 0 && input.stepSeconds === 0
  const range = input.rangeSeconds >= 30 && input.rangeSeconds <= 3600 &&
    (input.stepSeconds === 0 || (input.stepSeconds >= 5 && input.stepSeconds <= 300))
  if (!instant && !range) throw invalidRequest()
  const jobId = input.jobId ?? crypto.randomUUID()
  if (typeof jobId !== 'string' || jobId.length === 0 || jobId.length > 128 || !safeContent(jobId)) {
    throw invalidRequest()
  }
  return { jobId, provider: input.provider, query: input.query, rangeSeconds: input.rangeSeconds, stepSeconds: input.stepSeconds }
}

export async function listTelemetryProviders(signal?: AbortSignal): Promise<TelemetryProvider[]> {
  const body = await requestTelemetry('telemetry.providers', {
    version: 1,
    operation: 'telemetry.providers',
  }, signal)
  return validateProviders(body)
}

export async function queryTelemetry(
  input: TelemetryQueryInput,
  signal?: AbortSignal,
): Promise<TelemetryQueryResult> {
  const validated = validateInput(input)
  const body = await requestTelemetry('telemetry.query', {
    version: 1,
    jobId: validated.jobId,
    operation: 'telemetry.query',
    provider: validated.provider,
    query: validated.query,
    rangeSeconds: validated.rangeSeconds,
    stepSeconds: validated.stepSeconds,
  }, signal)
  return validateQueryResult(body, validated)
}

export type {
  TelemetryPoint,
  TelemetryProvider,
  TelemetryProviderId,
  TelemetryProvenance,
  TelemetryQueryInput,
  TelemetryQueryResult,
  TelemetrySeries,
  TelemetryWarning,
} from './types'

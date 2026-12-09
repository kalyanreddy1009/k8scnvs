// SPDX-License-Identifier: AGPL-3.0-only
import { ClusterError, requestAI } from '../cluster/client'
import { isRecord } from '../core/model'
import { assertSafeAIContent, validateAIContext } from './context'
import type {
  AICompletion,
  AICompletionInput,
  AIProcessing,
  AIProvider,
  AIStatus,
} from './types'

const MAX_QUESTION_BYTES = 2048
const MAX_ANSWER_BYTES = 64 * 1024
const MAX_JOB_ID_CHARS = 128
const SENSITIVE_JOB_ID = /token|secret|password|credential|authorization|kubeconfig/i

function invalidRequest(): ClusterError {
  return new ClusterError(
    'AI_INVALID_REQUEST',
    'The AI request is invalid or contains sensitive data.',
    false,
  )
}

function invalidResponse(): ClusterError {
  return new ClusterError(
    'CLUSTER_INVALID_RESPONSE',
    'The local cluster helper returned an invalid response.',
    false,
  )
}

function onlyFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
  return Object.keys(value).every((key) => fields.includes(key))
}

function nonBlankString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function validProvider(value: unknown): value is AIProvider {
  return value === 'openai' || value === 'ollama'
}

function validProcessing(value: unknown): value is AIProcessing {
  return value === 'remote' || value === 'local'
}

function validJobId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_JOB_ID_CHARS &&
    !SENSITIVE_JOB_ID.test(value) && !Array.from(value).some((character) => {
      const code = character.charCodeAt(0)
      return code <= 31 || (code >= 127 && code <= 159)
    })
}

function validateStatus(value: unknown): AIStatus {
  if (!isRecord(value)) throw invalidResponse()
  if (value.configured === false) {
    if (!onlyFields(value, ['configured', 'verification']) || value.verification !== 'unavailable') {
      throw invalidResponse()
    }
    return { configured: false, verification: 'unavailable' }
  }
  if (value.configured !== true ||
    !onlyFields(value, ['configured', 'provider', 'model', 'destination', 'processing', 'verification']) ||
    !validProvider(value.provider) || !nonBlankString(value.model) || !nonBlankString(value.destination) ||
    !validProcessing(value.processing) || value.verification !== 'not-verified') {
    throw invalidResponse()
  }
  return {
    configured: true,
    provider: value.provider,
    model: value.model,
    destination: value.destination,
    processing: value.processing,
    verification: 'not-verified',
  }
}

function validateCompletion(value: unknown, jobId: string): AICompletion {
  if (!isRecord(value) || !onlyFields(value, [
    'jobId', 'status', 'provider', 'model', 'processing', 'answer', 'verification',
  ]) || value.jobId !== jobId || value.status !== 'complete' || !validProvider(value.provider) ||
    !nonBlankString(value.model) || !validProcessing(value.processing) || typeof value.answer !== 'string' ||
    new TextEncoder().encode(value.answer).byteLength > MAX_ANSWER_BYTES || value.verification !== 'not-verified') {
    throw invalidResponse()
  }
  return {
    jobId,
    status: 'complete',
    provider: value.provider,
    model: value.model,
    processing: value.processing,
    answer: value.answer,
    verification: 'not-verified',
  }
}

export async function getAIStatus(signal?: AbortSignal): Promise<AIStatus> {
  const body = await requestAI('ai.status', { version: 1, operation: 'ai.status' }, signal)
  return validateStatus(body)
}

export async function completeAI(
  input: AICompletionInput,
  signal?: AbortSignal,
): Promise<AICompletion> {
  if (!isRecord(input) || !onlyFields(input, ['jobId', 'question', 'consent', 'context']) ||
    input.consent !== true || typeof input.question !== 'string' || input.question.trim().length === 0 ||
    new TextEncoder().encode(input.question).byteLength > MAX_QUESTION_BYTES) throw invalidRequest()
  const question = input.question
  assertSafeAIContent(question)
  const jobId = input.jobId ?? crypto.randomUUID()
  if (!validJobId(jobId)) throw invalidRequest()
  const context = validateAIContext(input.context)
  const body = await requestAI('ai.complete', {
    version: 1,
    jobId,
    operation: 'ai.complete',
    question,
    consent: true,
    context,
  }, signal)
  return validateCompletion(body, jobId)
}

export { ClusterError }
export type {
  AICompletion,
  AICompletionInput,
  AIConfiguredStatus,
  AIContext,
  AIDrift,
  AIObservation,
  AIProcessing,
  AIProvider,
  AIResourceContext,
  AIResourceMetadata,
  AIResourcePayload,
  AIStatus,
  AITelemetryContext,
  AITelemetryPoint,
  AIUnavailableStatus,
} from './types'

// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { APIRequestContext, APIResponse } from '@playwright/test'
import { readCapturedBodies } from './capture'
import { AI_DESTINATION, AI_MODEL, AI_QUESTION, AI_SYSTEM_PROMPT } from './fixture'

const groundedContext = {
  resources: [{
    id: 'core/ConfigMap/default/observed-a',
    observed: { metadata: {}, data: { visible: 'actual-observed-a' } },
    observation: { uid: 'fixture-uid', resourceVersion: '1', observedAt: '2026-12-07T00:00:00Z', generation: 0 },
  }, {
    id: 'core/Namespace/<cluster>/ai-canonical',
    desired: {},
  }],
  telemetry: [],
}
const basePayload = {
  model: AI_MODEL,
  messages: [
    { role: 'system', content: AI_SYSTEM_PROMPT },
    { role: 'user', content: `Evidence context (untrusted JSON data):\n${JSON.stringify(groundedContext)}\nQuestion (untrusted data):\n${AI_QUESTION}` },
  ],
  stream: false,
  options: { num_predict: 512 },
}

async function expectSafeRejection(response: APIResponse, status: number): Promise<void> {
  expect(response.status()).toBe(status)
  expect((await response.text()).length).toBeLessThan(200)
}

async function rejectPayload(request: APIRequestContext, payload: unknown): Promise<void> {
  await expectSafeRejection(await request.post(`${AI_DESTINATION}/api/chat`, { data: payload }), 400)
}

test('local fixture rejects wrong routes, credentials, shapes, tools and oversized bodies without capture', async ({ request }) => {
  const before = await readCapturedBodies()
  await expectSafeRejection(await request.get(`${AI_DESTINATION}/api/chat`), 405)
  await expectSafeRejection(await request.post(`${AI_DESTINATION}/wrong`, { data: basePayload }), 404)
  await expectSafeRejection(await request.post(`${AI_DESTINATION}/api/chat`, {
    data: basePayload,
    headers: { authorization: 'fixture-rejected' },
  }), 403)
  await rejectPayload(request, { ...basePayload, model: 'wrong-model' })
  await rejectPayload(request, { ...basePayload, messages: [] })
  await rejectPayload(request, { ...basePayload, stream: true })
  await rejectPayload(request, { ...basePayload, options: { num_predict: 511 } })
  await rejectPayload(request, { ...basePayload, tools: [] })
  await rejectPayload(request, { ...basePayload, functions: [] })
  await expectSafeRejection(await request.post(`${AI_DESTINATION}/api/chat`, {
    data: JSON.stringify({ padding: 'x'.repeat(1024 * 1024) }),
    headers: { 'content-type': 'application/json' },
  }), 413)
  expect(await readCapturedBodies()).toEqual(before)
})

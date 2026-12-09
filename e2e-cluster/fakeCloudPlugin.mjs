// SPDX-License-Identifier: AGPL-3.0-only
// Test-only local ExecCredential plugin. The token is emitted to the fixture helper, never logged.
const token = process.env.FAKE_PROVIDER_TOKEN
if (!token) throw new Error('FAKE_PROVIDER_TOKEN is required')
process.stdout.write(JSON.stringify({
  apiVersion: 'client.authentication.k8s.io/v1beta1',
  kind: 'ExecCredential',
  spec: { interactive: false },
  status: {
    token,
    expirationTimestamp: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  },
}))

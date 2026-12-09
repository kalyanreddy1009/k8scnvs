// SPDX-License-Identifier: AGPL-3.0-only
import { stringify } from 'yaml'

export interface TokenKubeconfigInput {
  server: string
  certificateAuthorityData: string
  token: string
  namespace?: string
}

const INVALID_SERVER = 'HTTPS server URL must be absolute and contain no userinfo, query, fragment, whitespace, or control characters.'
const INVALID_CA = 'CA certificate must contain only valid PEM CERTIFICATE blocks.'
const INVALID_TOKEN = 'Token must be nonblank, at most 4096 characters, and contain no whitespace or control characters.'
const INVALID_NAMESPACE = 'Namespace must be an optional DNS1123 label.'
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const DNS1123_LABEL = /^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/

function hasWhitespaceOrControl(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || /\s/u.test(character)) return true
  }
  return false
}

function validateServer(server: string): void {
  try {
    const url = new URL(server)
    const authority = server.slice(server.indexOf('://') + 3).split(/[/?#]/, 1)[0]
    if (!server.startsWith('https://') || url.protocol !== 'https:' || !url.hostname || !authority ||
      url.username || url.password || authority.includes('@') ||
      server.includes('?') || server.includes('#') || server.includes('\\') ||
      hasWhitespaceOrControl(server)) throw new Error(INVALID_SERVER)
  } catch {
    throw new Error(INVALID_SERVER)
  }
}

function validateCertificateAuthority(certificateAuthorityData: string): void {
  const pem = certificateAuthorityData.replaceAll('\r\n', '\n')
  if (!pem || pem.includes('\r')) throw new Error(INVALID_CA)
  const block = /-----BEGIN CERTIFICATE-----\n([A-Za-z0-9+/=\n]+?)-----END CERTIFICATE-----/g
  let end = 0
  let count = 0
  for (const match of pem.matchAll(block)) {
    if (!/^[ \t\n]*$/.test(pem.slice(end, match.index))) throw new Error(INVALID_CA)
    const encoded = match[1]!.replaceAll('\n', '')
    if (!encoded || encoded.length % 4 !== 0 || !BASE64.test(encoded)) throw new Error(INVALID_CA)
    end = match.index! + match[0].length
    count += 1
  }
  if (count === 0 || !/^[ \t\n]*$/.test(pem.slice(end))) throw new Error(INVALID_CA)
}

export function buildTokenKubeconfig({
  server,
  certificateAuthorityData,
  token,
  namespace,
}: TokenKubeconfigInput): string {
  validateServer(server)
  validateCertificateAuthority(certificateAuthorityData)
  if (!token || token.length > 4096 || hasWhitespaceOrControl(token)) {
    throw new Error(INVALID_TOKEN)
  }
  if (namespace !== undefined && namespace !== '' &&
    (namespace.length > 63 || !DNS1123_LABEL.test(namespace))) throw new Error(INVALID_NAMESPACE)

  return stringify({
    apiVersion: 'v1',
    kind: 'Config',
    clusters: [{ name: 'token', cluster: { server, 'certificate-authority-data': btoa(certificateAuthorityData) } }],
    contexts: [{ name: 'token', context: { cluster: 'token', user: 'token', namespace: namespace || 'default' } }],
    'current-context': 'token',
    users: [{ name: 'token', user: { token } }],
  })
}

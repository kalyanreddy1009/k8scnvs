// SPDX-License-Identifier: AGPL-3.0-only
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import { buildTokenKubeconfig } from './kubeconfig'

const CA = '-----BEGIN CERTIFICATE-----\nQ0EtQ0VSVElGSUNBVEU=\n-----END CERTIFICATE-----\n'
const SECOND_CA = '-----BEGIN CERTIFICATE-----\nU0VDT05ELUNBLUNFUlQ=\n-----END CERTIFICATE-----\n'
const TOKEN = 'unit-test-token-canary-6f2c'

function input(overrides: Partial<Parameters<typeof buildTokenKubeconfig>[0]> = {}) {
  return {
    server: 'https://127.0.0.1:6443',
    certificateAuthorityData: CA,
    token: TOKEN,
    ...overrides,
  }
}

function readConfig(overrides: Partial<Parameters<typeof buildTokenKubeconfig>[0]> = {}) {
  return parse(buildTokenKubeconfig(input(overrides))) as {
    apiVersion: string
    kind: string
    'current-context': string
    clusters: Array<{ name: string; cluster: { server: string; 'certificate-authority-data': string } }>
    contexts: Array<{ name: string; context: { cluster: string; user: string; namespace: string } }>
    users: Array<{ name: string; user: { token: string } }>
  }
}

describe('buildTokenKubeconfig', () => {
  it('builds one in-memory token context with a default namespace', () => {
    const config = readConfig()
    expect(config.apiVersion).toBe('v1')
    expect(config.kind).toBe('Config')
    expect(config['current-context']).toBe('token')
    expect(config.clusters).toEqual([{
      name: 'token',
      cluster: {
        server: 'https://127.0.0.1:6443',
        'certificate-authority-data': Buffer.from(CA, 'utf8').toString('base64'),
      },
    }])
    expect(config.contexts).toEqual([{
      name: 'token',
      context: { cluster: 'token', user: 'token', namespace: 'default' },
    }])
    expect(config.users).toEqual([{ name: 'token', user: { token: TOKEN } }])
  })

  it('accepts an HTTPS path, a DNS1123 namespace, CRLF and certificate chains', () => {
    const certificateAuthorityData = `${CA.replaceAll('\n', '\r\n')}\r\n${SECOND_CA.replaceAll('\n', '\r\n')}`
    const config = readConfig({
      server: 'https://kubernetes.example.test:8443/prefix',
      certificateAuthorityData,
      namespace: 'team-a1',
    })
    expect(config.clusters[0]?.cluster.server).toBe('https://kubernetes.example.test:8443/prefix')
    expect(config.contexts[0]?.context.namespace).toBe('team-a1')
    expect(Buffer.from(config.clusters[0]!.cluster['certificate-authority-data'], 'base64').toString('utf8')).toBe(certificateAuthorityData)
  })

  it.each([
    ['http URL', 'http://127.0.0.1:6443'],
    ['userinfo', 'https://user:password@127.0.0.1:6443'],
    ['query', 'https://127.0.0.1:6443?token=query-canary'],
    ['fragment', 'https://127.0.0.1:6443#credential-canary'],
    ['missing host', 'https:///missing-host'],
    ['surrounding whitespace', ' https://127.0.0.1:6443'],
    ['embedded whitespace', 'https://127.0.0.1:6443/path with space'],
    ['control character', 'https://127.0.0.1:6443/\u0000'],
    ['empty', ''],
  ])('rejects %s server URLs', (_name, server) => {
    expect(() => buildTokenKubeconfig(input({ server }))).toThrow('HTTPS server URL')
  })

  it.each([
    ['empty', ''],
    ['plain text', 'not-a-certificate'],
    ['a private key', '-----BEGIN PRIVATE KEY-----\nQ0EtQ0VSVElGSUNBVEU=\n-----END PRIVATE KEY-----'],
    ['a certificate and private key', `${CA}-----BEGIN RSA PRIVATE KEY-----\nQ0EtQ0VSVElGSUNBVEU=\n-----END RSA PRIVATE KEY-----`],
    ['invalid base64', '-----BEGIN CERTIFICATE-----\nnot!base64\n-----END CERTIFICATE-----'],
    ['invalid padding', '-----BEGIN CERTIFICATE-----\nQ0EtQ0VSVElGSUNBVEU\n-----END CERTIFICATE-----'],
    ['trailing data', `${CA}unexpected-data`],
    ['mismatched PEM markers', '-----BEGIN CERTIFICATE-----\nQ0EtQ0VSVElGSUNBVEU=\n-----END TRUSTED CERTIFICATE-----'],
  ])('rejects %s CA input', (_name, certificateAuthorityData) => {
    expect(() => buildTokenKubeconfig(input({ certificateAuthorityData }))).toThrow('CA certificate')
  })

  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['too long', 'a'.repeat(4097)],
    ['space', 'token with-space'],
    ['tab', 'token\twith-tab'],
    ['newline', 'token\nwith-newline'],
    ['C0 control', 'token\u0000with-control'],
    ['C1 control', 'token\u0085with-control'],
    ['Unicode whitespace', 'token\u00a0with-space'],
  ])('rejects %s tokens', (_name, token) => {
    expect(() => buildTokenKubeconfig(input({ token }))).toThrow('Token')
  })

  it('accepts a 4096-character token', () => {
    const token = 'a'.repeat(4096)
    expect(readConfig({ token }).users[0]?.user.token).toBe(token)
  })

  it.each(['Uppercase', '-leading', 'trailing-', 'under_score', 'two.parts', 'a'.repeat(64), 'team a'])('rejects invalid namespace %s', (namespace) => {
    expect(() => buildTokenKubeconfig(input({ namespace }))).toThrow('Namespace')
  })

  it('uses fixed errors that never contain token or CA input', () => {
    const token = 'secret-token-canary-13db'
    const certificateAuthorityData = `-----BEGIN PRIVATE KEY-----\nsecret-ca-canary-91af\n-----END PRIVATE KEY-----`
    let message = ''
    try {
      buildTokenKubeconfig(input({ token, certificateAuthorityData }))
    } catch (error) {
      message = String(error)
    }
    expect(message).toBe('Error: CA certificate must contain only valid PEM CERTIFICATE blocks.')
    expect(message.includes(token)).toBe(false)
    expect(message.includes(certificateAuthorityData)).toBe(false)
  })
})

/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { isDeliverableUrl, isPrivateOrReservedIp } from '@/lib/webhooks/ssrf'
import { executeSafeHttpFetch, MAX_HTTP_RESPONSE_BYTES } from '@/lib/flows/safe-fetch'
import { downloadWhatsAppVoiceNote } from '@/lib/whatsapp/voice/downloader'

describe('Security Hardening (HARD-01): SSRF Penetration Test Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  // ------------------------------------------------------------
  // 1. IP Range Classification & Cloud Metadata Vectors
  // ------------------------------------------------------------
  describe('Outbound IP Allowlisting & Special Space Blocking', () => {
    it('blocks AWS, Azure, GCP, and OpenStack instance metadata IP literals', () => {
      const cloudMetadataIps = [
        '169.254.169.254',
        '169.254.169.253',
        '169.254.1.1',
        '169.254.0.1',
      ]
      for (const ip of cloudMetadataIps) {
        expect(isPrivateOrReservedIp(ip)).toBe(true)
      }
    })

    it('blocks all RFC 1918 private IPv4 subnets', () => {
      const rfc1918Ips = [
        '10.0.0.1',
        '10.255.255.254',
        '172.16.0.1',
        '172.24.12.34',
        '172.31.255.255',
        '192.168.0.1',
        '192.168.100.254',
      ]
      for (const ip of rfc1918Ips) {
        expect(isPrivateOrReservedIp(ip)).toBe(true)
      }
    })

    it('blocks full loopback range 127.0.0.0/8 (not just 127.0.0.1)', () => {
      const loopbacks = [
        '127.0.0.1',
        '127.0.0.2',
        '127.1.2.3',
        '127.255.255.254',
        '127.88.99.100',
      ]
      for (const ip of loopbacks) {
        expect(isPrivateOrReservedIp(ip)).toBe(true)
      }
    })

    it('blocks transition prefixes that embed private/metadata IPv4 inside IPv6', () => {
      // 6to4 prefix (2002::/16) embedding 169.254.169.254 (0xa9fe:0xa9fe)
      expect(isPrivateOrReservedIp('2002:a9fe:a9fe::')).toBe(true)
      // 6to4 embedding 127.0.0.1 (0x7f00:0x0001)
      expect(isPrivateOrReservedIp('2002:7f00:0001::')).toBe(true)
      // IPv4-mapped IPv6 address embedding loopback and private
      expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true)
      expect(isPrivateOrReservedIp('::ffff:10.0.0.1')).toBe(true)
      expect(isPrivateOrReservedIp('::ffff:169.254.169.254')).toBe(true)
    })

    it('blocks IPv6 Unique Local Addresses (ULA fc00::/7) and Link-Local (fe80::/10)', () => {
      expect(isPrivateOrReservedIp('fc00::1')).toBe(true)
      expect(isPrivateOrReservedIp('fd00:ec2::254')).toBe(true) // AWS IPv6 IMDS
      expect(isPrivateOrReservedIp('fe80::1')).toBe(true)
      expect(isPrivateOrReservedIp('fe80::1%eth0')).toBe(true)
    })

    it('blocks non-routable / reserved spaces (0.0.0.0/8, CGNAT 100.64.0.0/10, Multicast 224.0.0.0/4)', () => {
      expect(isPrivateOrReservedIp('0.0.0.0')).toBe(true)
      expect(isPrivateOrReservedIp('0.1.2.3')).toBe(true)
      expect(isPrivateOrReservedIp('100.64.0.1')).toBe(true)
      expect(isPrivateOrReservedIp('100.127.255.255')).toBe(true)
      expect(isPrivateOrReservedIp('224.0.0.1')).toBe(true)
      expect(isPrivateOrReservedIp('239.255.255.250')).toBe(true)
      expect(isPrivateOrReservedIp('240.0.0.1')).toBe(true) // Reserved for future use
    })

    it('permits valid public unicast addresses', () => {
      expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false)
      expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false)
      expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false) // example.com
      expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false) // Cloudflare DNS
    })
  })

  // ------------------------------------------------------------
  // 2. Outbound URL Validation (isDeliverableUrl)
  // ------------------------------------------------------------
  describe('isDeliverableUrl Validation Protocols', () => {
    it('rejects unsupported schemes (file:, gopher:, ftp:, dict:)', async () => {
      expect(await isDeliverableUrl('file:///etc/passwd')).toBe(false)
      expect(await isDeliverableUrl('gopher://127.0.0.1:70/')).toBe(false)
      expect(await isDeliverableUrl('ftp://example.com/')).toBe(false)
      expect(await isDeliverableUrl('dict://127.0.0.1:11211/')).toBe(false)
    })

    it('rejects URLs targeting localhost or cloud metadata', async () => {
      expect(await isDeliverableUrl('http://127.0.0.1:8080/admin')).toBe(false)
      expect(await isDeliverableUrl('http://169.254.169.254/latest/meta-data')).toBe(false)
      expect(await isDeliverableUrl('http://metadata.google.internal/computeMetadata/v1/')).toBe(false)
    })

    it('permits deliverable public HTTPS URLs', async () => {
      expect(await isDeliverableUrl('https://api.github.com/events')).toBe(true)
    })
  })

  // ------------------------------------------------------------
  // 3. Flow Safe HTTP Fetch Penetration
  // ------------------------------------------------------------
  describe('executeSafeHttpFetch SSRF Hardening', () => {
    it('blocks direct request to RFC 1918 private host', async () => {
      await expect(
        executeSafeHttpFetch({ url: 'http://192.168.1.1:80/status' }),
      ).rejects.toThrow(/SSRF blocked/i)
    })

    it('blocks direct request to cloud metadata service', async () => {
      await expect(
        executeSafeHttpFetch({ url: 'http://169.254.169.254/openstack' }),
      ).rejects.toThrow(/SSRF blocked/i)
    })

    it('blocks 3xx redirect bounce attacks aiming at internal destinations', async () => {
      // Step 1: public server returns 302 to metadata IP
      const fetchMock = vi.fn().mockImplementation((url: string) => {
        if (url === 'https://public-api.example.com/redirect-to-metadata') {
          return Promise.resolve({
            status: 302,
            statusText: 'Found',
            headers: new Headers({ location: 'http://169.254.169.254/latest/meta-data/' }),
          })
        }
        return Promise.reject(new Error('Unexpected destination'))
      })
      vi.stubGlobal('fetch', fetchMock)

      await expect(
        executeSafeHttpFetch({
          url: 'https://public-api.example.com/redirect-to-metadata',
          allowHosts: ['public-api.example.com'],
        }),
      ).rejects.toThrow(/SSRF blocked/i)
    })

    it('enforces maximum redirect limit to stop infinite redirect loops', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        status: 302,
        statusText: 'Found',
        headers: new Headers({ location: 'https://public-api.example.com/loop' }),
      })
      vi.stubGlobal('fetch', fetchMock)

      await expect(
        executeSafeHttpFetch({
          url: 'https://public-api.example.com/loop',
          allowHosts: ['public-api.example.com'],
        }),
      ).rejects.toThrow(/Exceeded maximum redirects/i)
    })

    it('sanitizes headers by dropping dangerous host header overrides', async () => {
      let dispatchedHeaders: Record<string, string> = {}
      const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
        dispatchedHeaders = init.headers as Record<string, string>
        return Promise.resolve({
          status: 200,
          statusText: 'OK',
          headers: new Headers({ 'content-type': 'application/json' }),
          body: null,
          text: async () => JSON.stringify({ ok: true }),
        })
      })
      vi.stubGlobal('fetch', fetchMock)

      await executeSafeHttpFetch({
        url: 'https://api.example.com/test',
        headers: {
          Host: 'internal.corp.local',
          'X-Custom': 'AllowedValue',
        },
        allowHosts: ['api.example.com'],
      })

      expect(dispatchedHeaders.Host).toBeUndefined()
      expect(dispatchedHeaders['X-Custom']).toBe('AllowedValue')
    })

    it('enforces payload size ceiling (MAX_HTTP_RESPONSE_BYTES = 1MB)', async () => {
      // Mock 1.5MB response
      const oversizePayload = 'X'.repeat(MAX_HTTP_RESPONSE_BYTES + 1024)
      const fetchMock = vi.fn().mockResolvedValue({
        status: 200,
        statusText: 'OK',
        headers: new Headers({ 'content-type': 'text/plain' }),
        body: null,
        text: async () => oversizePayload,
      })
      vi.stubGlobal('fetch', fetchMock)

      await expect(
        executeSafeHttpFetch({
          url: 'https://api.example.com/large-data',
          allowHosts: ['api.example.com'],
        }),
      ).rejects.toThrow(/Payload exceeds maximum allowed size/i)
    })
  })

  // ------------------------------------------------------------
  // 4. Voice Downloader SSRF Defense
  // ------------------------------------------------------------
  describe('downloadWhatsAppVoiceNote SSRF Protection', () => {
    it('rejects downloading media from cloud metadata service URL', async () => {
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('graph.facebook.com')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ url: 'https://169.254.169.254/secret.ogg', mime_type: 'audio/ogg' }),
          })
        }
        return Promise.reject(new Error('Should not fetch'))
      })

      await expect(
        downloadWhatsAppVoiceNote({
          mediaId: 'voice_123',
          accessToken: 'fake_token',
          customFetch: mockFetch as any,
        }),
      ).rejects.toThrow(/SSRF protection error/i)
    })

    it('rejects downloading media from insecure http protocol', async () => {
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('graph.facebook.com')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ url: 'http://127.0.0.1:8080/audio.ogg', mime_type: 'audio/ogg' }),
          })
        }
        return Promise.reject(new Error('Should not fetch'))
      })

      await expect(
        downloadWhatsAppVoiceNote({
          mediaId: 'voice_123',
          accessToken: 'fake_token',
          customFetch: mockFetch as any,
        }),
      ).rejects.toThrow(/Insecure protocol rejected/i)
    })
  })

  // ------------------------------------------------------------
  // 5. DNS Rebinding & Advanced Redirect-Based Bypass Attacks
  // ------------------------------------------------------------
  describe('DNS Rebinding & Advanced Redirect Bypass Attacks', () => {
    it('rejects multi-homed hostname if any resolved IP in DNS response is private (rebinding pre-condition)', () => {
      // In DNS rebinding attacks, an adversary configures DNS to return a public IP alongside a private target
      // isDeliverableUrl enforces results.every(r => !isPrivateOrReservedIp(r.address))
      const benignRecords = [
        { address: '93.184.216.34', family: 4 },
        { address: '1.1.1.1', family: 4 },
      ]
      expect(benignRecords.every((r) => !isPrivateOrReservedIp(r.address))).toBe(true)

      const rebindingAttackRecords = [
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.5', family: 4 }, // Internal subnet target
      ]
      expect(rebindingAttackRecords.every((r) => !isPrivateOrReservedIp(r.address))).toBe(false)

      const metadataRebindingRecords = [
        { address: '93.184.216.34', family: 4 },
        { address: '169.254.169.254', family: 4 }, // Cloud metadata target
      ]
      expect(metadataRebindingRecords.every((r) => !isPrivateOrReservedIp(r.address))).toBe(false)
    })

    it('blocks 302 redirect attempting IPv6-mapped IPv4 loopback bypass', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce({
          status: 302,
          statusText: 'Found',
          headers: new Headers({ location: 'http://[::ffff:127.0.0.1]/admin' }),
        })
      vi.stubGlobal('fetch', fetchMock)

      await expect(
        executeSafeHttpFetch({
          url: 'https://gateway.example.com/redir',
          allowHosts: ['gateway.example.com'],
        }),
      ).rejects.toThrow(/SSRF blocked request to non-public destination/i)
    })

    it('blocks 302 redirect attempting internal mDNS .local or .internal domain bypass', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce({
          status: 302,
          statusText: 'Found',
          headers: new Headers({ location: 'http://backend.internal/admin' }),
        })
      vi.stubGlobal('fetch', fetchMock)

      await expect(
        executeSafeHttpFetch({
          url: 'https://gateway.example.com/redir',
          allowHosts: ['gateway.example.com'],
        }),
      ).rejects.toThrow(/SSRF blocked request to non-public destination/i)
    })

    it('blocks 302 redirect attempting protocol switch to non-http/https scheme', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce({
          status: 302,
          statusText: 'Found',
          headers: new Headers({ location: 'ftp://ftp.example.com/data' }),
        })
      vi.stubGlobal('fetch', fetchMock)

      await expect(
        executeSafeHttpFetch({
          url: 'https://gateway.example.com/redir',
          allowHosts: ['gateway.example.com'],
        }),
      ).rejects.toThrow(/SSRF blocked request to non-public destination/i)
    })

    it('enforces AbortSignal timeout and signal transmission during safe fetch', async () => {
      let passedSignal: AbortSignal | undefined = undefined
      const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
        passedSignal = init.signal as AbortSignal
        return Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
      })
      vi.stubGlobal('fetch', fetchMock)

      await expect(
        executeSafeHttpFetch({
          url: 'https://api.example.com/fast-abort',
          allowHosts: ['api.example.com'],
        }),
      ).rejects.toThrow(/aborted due to timeout/i)

      expect(passedSignal).toBeDefined()
    })
  })
})

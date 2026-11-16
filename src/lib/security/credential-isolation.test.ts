/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect } from 'vitest'
import { encrypt, decrypt, isLegacyFormat } from '@/lib/whatsapp/encryption'
import { getSystemMonitoringReport } from '@/lib/analytics/monitoring'
import { generateAnalyticsCsv } from '@/lib/analytics/export'

describe('Security Hardening (HARD-01): Credential Isolation & Encryption Verification', () => {
  const sampleSecret = 'sk-proj-test1234567890abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'

  // ------------------------------------------------------------
  // 1. AES-256-GCM Envelope Encryption & Tamper Proofing
  // ------------------------------------------------------------
  it('encrypts secrets using AES-256-GCM with authenticated tags and decrypts faithfully', () => {
    const ciphertext = encrypt(sampleSecret)

    expect(ciphertext).not.toBe(sampleSecret)
    expect(isLegacyFormat(ciphertext)).toBe(false)

    // Decrypt must reproduce exact secret
    const decrypted = decrypt(ciphertext)
    expect(decrypted).toBe(sampleSecret)
  })

  it('guarantees IV freshness: encrypting the same secret twice produces distinct ciphertexts', () => {
    const c1 = encrypt(sampleSecret)
    const c2 = encrypt(sampleSecret)

    expect(c1).not.toBe(c2)
    expect(decrypt(c1)).toBe(sampleSecret)
    expect(decrypt(c2)).toBe(sampleSecret)
  })

  it('detects tampering and refuses decryption when ciphertext or authentication tag is modified', () => {
    const ciphertext = encrypt(sampleSecret)
    const parts = ciphertext.split(':')
    expect(parts).toHaveLength(3) // iv:tag:data

    // 1. Tamper with ciphertext
    const tamperedData = parts[0] + ':' + parts[1] + ':' + parts[2].slice(0, -4) + 'AAAA'
    expect(() => decrypt(tamperedData)).toThrow()

    // 2. Tamper with auth tag
    const tamperedTag = parts[0] + ':' + 'A'.repeat(parts[1].length) + ':' + parts[2]
    expect(() => decrypt(tamperedTag)).toThrow()

    // 3. Tamper with IV
    const tamperedIv = 'B'.repeat(parts[0].length) + ':' + parts[1] + ':' + parts[2]
    expect(() => decrypt(tamperedIv)).toThrow()
  })

  // ------------------------------------------------------------
  // 2. Subsystem Health Diagnostics Secret Scrubbing
  // ------------------------------------------------------------
  it('sanitizes health diagnostic outputs to ensure no tokens or credentials are leaked', async () => {
    const mockSupabase: any = {
      from: (table: string) => {
        if (table === 'whatsapp_config' || table === 'whatsapp_configs') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    phone_number: '+15551234567',
                    phone_number_id: 'pn_123',
                    access_token: 'secret-meta-access-token',
                    quality_rating: 'GREEN',
                  },
                  error: null,
                }),
              }),
            }),
          }
        }
        if (table === 'telegram_configs') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    bot_token: '123456789:ABCdefGHIjklMNOpqrSTUvwxYZ',
                    webhook_secret: 'telegram-secret-hash',
                    bot_username: 'wacrm_bot',
                  },
                  error: null,
                }),
              }),
            }),
          }
        }
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }
      },
      rpc: async () => ({ data: 1, error: null }),
    }

    const report = await getSystemMonitoringReport(mockSupabase, '00000000-0000-0000-0000-000000000001')
    const jsonStr = JSON.stringify(report)

    // Verify secrets are NOT leaked in output
    expect(jsonStr).not.toContain('secret-meta-access-token')
    expect(jsonStr).not.toContain('123456789:ABCdefGHIjklMNOpqrSTUvwxYZ')
    expect(jsonStr).not.toContain('telegram-secret-hash')
  })

  // ------------------------------------------------------------
  // 3. CSV Export Sensitive Data Scrubbing
  // ------------------------------------------------------------
  it('guarantees CSV exports do not leak prompt bodies or decrypted API tokens', async () => {
    const mockSupabase: any = {
      from: (table: string) => {
        if (table === 'ai_usage_log') {
          return {
            select: () => ({
              eq: () => ({
                gte: () => ({
                  lte: async () => ({
                    data: [
                      {
                        id: 'u-1',
                        provider: 'openai',
                        model: 'openai:gpt-4o',
                        prompt_tokens: 150,
                        completion_tokens: 60,
                        cost_usd: 0.0015,
                        // Internal raw prompt should NEVER be present in usage log or export
                        raw_prompt: 'Confidential corporate customer strategy prompt',
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          }
        }
        return {
          select: () => ({
            eq: () => ({
              gte: () => ({
                lte: async () => ({ data: [], error: null }),
              }),
            }),
          }),
        }
      },
    }

    const filter = { startDate: '2026-10-01T00:00:00Z', endDate: '2026-10-31T23:59:59Z' }
    const { csv } = await generateAnalyticsCsv(mockSupabase, '00000000-0000-0000-0000-000000000001', 'ai_usage', filter)

    expect(csv).not.toContain('Confidential corporate customer strategy prompt')
    expect(csv).toContain('"openai:gpt-4o"')
    expect(csv).toContain('"openai"')
  })
})


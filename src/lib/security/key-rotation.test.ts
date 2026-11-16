import { describe, it, expect } from 'vitest'
import crypto from 'node:crypto'
import { decryptWithKey, encryptWithKey } from '../../../scripts/rotate-encryption-key'

describe('Master Key Rotation Integrity & Re-encryption (HARD-03)', () => {
  const oldKeyHex = '1111111111111111111111111111111111111111111111111111111111111111'
  const newKeyHex = '2222222222222222222222222222222222222222222222222222222222222222'

  const oldKeyBuf = Buffer.from(oldKeyHex, 'hex')
  const newKeyBuf = Buffer.from(newKeyHex, 'hex')

  const plaintext = 'sk-proj-super-secret-production-provider-key-12345'

  it('correctly decrypts GCM payload with old key and re-encrypts with new key', () => {
    // 1. Encrypt with old key
    const oldEncrypted = encryptWithKey(plaintext, oldKeyBuf)
    expect(oldEncrypted.split(':')).toHaveLength(3)

    // 2. Decrypt with old key
    const decrypted = decryptWithKey(oldEncrypted, oldKeyBuf)
    expect(decrypted).toBe(plaintext)

    // 3. Re-encrypt with new key
    const newEncrypted = encryptWithKey(decrypted, newKeyBuf)
    expect(newEncrypted.split(':')).toHaveLength(3)
    expect(newEncrypted).not.toBe(oldEncrypted)

    // 4. Verify decrypt with new key
    const finalPlain = decryptWithKey(newEncrypted, newKeyBuf)
    expect(finalPlain).toBe(plaintext)

    // 5. Old key must now fail to decrypt new payload
    expect(() => decryptWithKey(newEncrypted, oldKeyBuf)).toThrow()
  })

  it('correctly upgrades legacy CBC payload to GCM format under new key', () => {
    // Manually create legacy 2-part CBC ciphertext
    const iv = crypto.randomBytes(16)
    const cipher = crypto.createCipheriv('aes-256-cbc', oldKeyBuf, iv)
    let ct = cipher.update(plaintext, 'utf8', 'hex')
    ct += cipher.final('hex')
    const legacyCbcPayload = `${iv.toString('hex')}:${ct}`
    expect(legacyCbcPayload.split(':')).toHaveLength(2)

    // Decrypt legacy CBC with old key
    const decrypted = decryptWithKey(legacyCbcPayload, oldKeyBuf)
    expect(decrypted).toBe(plaintext)

    // Re-encrypt produces 3-part GCM payload with new key
    const upgraded = encryptWithKey(decrypted, newKeyBuf)
    expect(upgraded.split(':')).toHaveLength(3)

    // Verifiable under new key
    expect(decryptWithKey(upgraded, newKeyBuf)).toBe(plaintext)
  })

  it('guarantees rollback capability: decrypting with new key and re-encrypting with old key restores original access', () => {
    // Encrypt with new key
    const newEncrypted = encryptWithKey(plaintext, newKeyBuf)

    // Rollback procedure: Decrypt with new key, re-encrypt with old key
    const rollbackDecrypted = decryptWithKey(newEncrypted, newKeyBuf)
    const restoredEncrypted = encryptWithKey(rollbackDecrypted, oldKeyBuf)

    // Original system with oldKey can decrypt restored credential
    expect(decryptWithKey(restoredEncrypted, oldKeyBuf)).toBe(plaintext)
  })

  it('detects tampering and rejects corrupted ciphertext during rotation', () => {
    const encrypted = encryptWithKey(plaintext, oldKeyBuf)
    const parts = encrypted.split(':')
    // Tamper with ciphertext
    const tamperedCt = parts[1].slice(0, -2) + (parts[1].slice(-2) === 'aa' ? 'bb' : 'aa')
    const tamperedPayload = `${parts[0]}:${tamperedCt}:${parts[2]}`

    expect(() => decryptWithKey(tamperedPayload, oldKeyBuf)).toThrow()
  })
})


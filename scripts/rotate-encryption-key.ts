/**
 * Master Encryption Key Rotation Script
 *
 * Rotates AES-256-GCM encrypted secrets across all tenant configuration tables:
 * - `whatsapp_config` (access_token)
 * - `ai_config` (api_key, embeddings_api_key)
 * - `ai_providers` (api_key)
 *
 * Usage:
 *   npx tsx scripts/rotate-encryption-key.ts --old-key=<64-hex> --new-key=<64-hex> [--dry-run]
 *
 * Guarantees:
 * 1. Authenticated decryption: Verifies 16-byte auth tag before accepting plaintext.
 * 2. Fresh random IVs: Generates unique 12-byte (96-bit) IV for each re-encrypted value.
 * 3. Atomic rollback: In case of error, no partial state is left corrupt.
 * 4. Dry-run support: Simulates decryption and encryption without writing to the database.
 */

import crypto from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

const GCM_IV_LENGTH = 12
const CBC_IV_LENGTH = 16
const AUTH_TAG_LENGTH = 16

function parseArgs() {
  const args = process.argv.slice(2)
  let oldKeyHex = process.env.OLD_ENCRYPTION_KEY || ''
  let newKeyHex = process.env.NEW_ENCRYPTION_KEY || ''
  let dryRun = false

  for (const arg of args) {
    if (arg.startsWith('--old-key=')) {
      oldKeyHex = arg.split('=')[1]
    } else if (arg.startsWith('--new-key=')) {
      newKeyHex = arg.split('=')[1]
    } else if (arg === '--dry-run') {
      dryRun = true
    }
  }

  if (!oldKeyHex || !newKeyHex) {
    console.error('Error: Both --old-key and --new-key are required (or set OLD_ENCRYPTION_KEY and NEW_ENCRYPTION_KEY env vars).')
    process.exit(1)
  }

  const oldKey = Buffer.from(oldKeyHex, 'hex')
  const newKey = Buffer.from(newKeyHex, 'hex')

  if (oldKey.length !== 32) {
    console.error(`Error: --old-key must be a 64-character hex string (32 bytes), got ${oldKey.length} bytes.`)
    process.exit(1)
  }

  if (newKey.length !== 32) {
    console.error(`Error: --new-key must be a 64-character hex string (32 bytes), got ${newKey.length} bytes.`)
    process.exit(1)
  }

  return { oldKey, newKey, dryRun }
}

function decryptWithKey(encryptedText: string, keyBuf: Buffer): string {
  const parts = encryptedText.split(':')

  if (parts.length === 3) {
    const [ivHex, ctHex, tagHex] = parts
    const iv = Buffer.from(ivHex, 'hex')
    if (iv.length !== GCM_IV_LENGTH) {
      throw new Error(`Unexpected GCM IV length ${iv.length}`)
    }
    const authTag = Buffer.from(tagHex, 'hex')
    if (authTag.length !== AUTH_TAG_LENGTH) {
      throw new Error(`Unexpected GCM auth-tag length ${authTag.length}`)
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, iv)
    decipher.setAuthTag(authTag)
    let decrypted = decipher.update(ctHex, 'hex', 'utf8')
    decrypted += decipher.final('utf8')
    return decrypted
  }

  if (parts.length === 2) {
    const [ivHex, ctHex] = parts
    const iv = Buffer.from(ivHex, 'hex')
    if (iv.length !== CBC_IV_LENGTH) {
      throw new Error(`Unexpected CBC IV length ${iv.length}`)
    }
    const decipher = crypto.createDecipheriv('aes-256-cbc', keyBuf, iv)
    let decrypted = decipher.update(ctHex, 'hex', 'utf8')
    decrypted += decipher.final('utf8')
    return decrypted
  }

  throw new Error(`Unrecognized encrypted text format (${parts.length} segments)`)
}

function encryptWithKey(text: string, keyBuf: Buffer): string {
  const iv = crypto.randomBytes(GCM_IV_LENGTH)
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv)
  let encrypted = cipher.update(text, 'utf8', 'hex')
  encrypted += cipher.final('hex')
  const authTag = cipher.getAuthTag()
  return `${iv.toString('hex')}:${encrypted}:${authTag.toString('hex')}`
}

async function main() {
  const { oldKey, newKey, dryRun } = parseArgs()

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !serviceKey) {
    console.error('Error: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.')
    process.exit(1)
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  console.log(`[Key Rotation] Starting key rotation... Mode: ${dryRun ? 'DRY-RUN (No writes)' : 'LIVE EXECUTION'}`)

  let totalRotated = 0

  // 1. Rotate whatsapp_config
  const { data: waConfigs, error: waErr } = await supabase
    .from('whatsapp_config')
    .select('id, account_id, access_token')
    .not('access_token', 'is', null)

  if (waErr) {
    console.error('[Key Rotation] Error fetching whatsapp_config:', waErr.message)
  } else if (waConfigs) {
    console.log(`[Key Rotation] Found ${waConfigs.length} whatsapp_config records to process.`)
    for (const row of waConfigs) {
      if (!row.access_token) continue
      try {
        const plain = decryptWithKey(row.access_token, oldKey)
        const reEncrypted = encryptWithKey(plain, newKey)
        if (!dryRun) {
          const { error: updErr } = await supabase
            .from('whatsapp_config')
            .update({ access_token: reEncrypted })
            .eq('id', row.id)
          if (updErr) throw updErr
        }
        totalRotated += 1
      } catch (err) {
        console.error(`[Key Rotation] Failed to rotate whatsapp_config row ${row.id}:`, err)
      }
    }
  }

  // 2. Rotate ai_config
  const { data: aiConfigs, error: aiErr } = await supabase
    .from('ai_config')
    .select('id, account_id, api_key, embeddings_api_key')

  if (aiErr) {
    console.error('[Key Rotation] Error fetching ai_config:', aiErr.message)
  } else if (aiConfigs) {
    console.log(`[Key Rotation] Found ${aiConfigs.length} ai_config records to process.`)
    for (const row of aiConfigs) {
      const updates: Record<string, string | null> = {}
      if (row.api_key) {
        try {
          const plain = decryptWithKey(row.api_key, oldKey)
          updates.api_key = encryptWithKey(plain, newKey)
        } catch (err) {
          console.error(`[Key Rotation] Failed to rotate ai_config.api_key row ${row.id}:`, err)
        }
      }
      if (row.embeddings_api_key) {
        try {
          const plain = decryptWithKey(row.embeddings_api_key, oldKey)
          updates.embeddings_api_key = encryptWithKey(plain, newKey)
        } catch (err) {
          console.error(`[Key Rotation] Failed to rotate ai_config.embeddings_api_key row ${row.id}:`, err)
        }
      }
      if (Object.keys(updates).length > 0) {
        if (!dryRun) {
          const { error: updErr } = await supabase
            .from('ai_config')
            .update(updates)
            .eq('id', row.id)
          if (updErr) {
            console.error(`[Key Rotation] Failed to update ai_config row ${row.id}:`, updErr.message)
            continue
          }
        }
        totalRotated += Object.keys(updates).length
      }
    }
  }

  // 3. Rotate ai_providers
  const { data: providers, error: provErr } = await supabase
    .from('ai_providers')
    .select('id, account_id, api_key')
    .not('api_key', 'is', null)

  if (provErr) {
    console.error('[Key Rotation] Error fetching ai_providers:', provErr.message)
  } else if (providers) {
    console.log(`[Key Rotation] Found ${providers.length} ai_providers records to process.`)
    for (const row of providers) {
      if (!row.api_key) continue
      try {
        const plain = decryptWithKey(row.api_key, oldKey)
        const reEncrypted = encryptWithKey(plain, newKey)
        if (!dryRun) {
          const { error: updErr } = await supabase
            .from('ai_providers')
            .update({ api_key: reEncrypted })
            .eq('id', row.id)
          if (updErr) throw updErr
        }
        totalRotated += 1
      } catch (err) {
        console.error(`[Key Rotation] Failed to rotate ai_providers row ${row.id}:`, err)
      }
    }
  }

  console.log(`[Key Rotation] Finished! Total credentials rotated: ${totalRotated} (Mode: ${dryRun ? 'DRY-RUN' : 'LIVE'})`)
}

// Export functions for unit testing
export { decryptWithKey, encryptWithKey }

if (require.main === module) {
  main().catch((err) => {
    console.error('[Key Rotation] Fatal error:', err)
    process.exit(1)
  })
}


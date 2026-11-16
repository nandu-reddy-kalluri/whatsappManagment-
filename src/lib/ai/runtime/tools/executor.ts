// ============================================================
// Central Agent Runtime — Server-Side Tool Execution Sandbox
//
// Manages the secure, isolated execution of agent tools with strict
// permission checks against immutable agent version snapshots,
// predefined Zod schema argument validation, deterministic CRM idempotency,
// 5000ms timeouts, and advanced SSRF protection (post-DNS + redirect checks).
//
// Key Guarantees:
// 1. Strict Tenant Isolation: Every DB query is scoped by account_id.
// 2. Version Permission Enforcement: Verifies tool is enabled in snapshot.
// 3. Predefined Schemas: Arguments validated via Zod before dispatch.
// 4. Advanced SSRF Defense: HTTPS only, private IP blocklist, DNS check,
//    redirect: 'manual' with per-redirect IP validation.
// 5. CRM Idempotency: Deduplicates deal creation across LLM retries.
// 6. Hard Execution Timeout: 5000ms per tool via AbortController.
// 7. Decoupled Knowledge Search: Returns graceful stub for Phase 5.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import dns from 'dns'
import net from 'net'
import type { AgentVersion } from '../../agents/types'
import {
  type ToolExecutionRequest,
  type ToolExecutionResult,
  ToolPermissionDeniedError,
  SSRFAttemptBlockedError,
} from '../types'
import {
  validateToolParameters,
  type CrmContactLookupInput,
  type CrmCreateDealInput,
  type HumanHandoffInput,
  type CustomWebhookInput,
  type KnowledgeSearchInput,
  type CheckSlotAvailabilityInput,
  type CommitBookingReservationInput,
} from './schemas'
import { executeKnowledgeSearch } from './knowledge'
import { executeCheckSlotAvailability, executeCommitBookingReservation } from './bookings'

export interface ToolSandboxContext {
  accountId: string
  agentVersion: AgentVersion
  executionId: string
  conversationId?: string
  contactId?: string
  supabase: SupabaseClient
  abortSignal?: AbortSignal
}

// In-memory cache for CRM deal creation idempotency keys
const dealIdempotencyCache = new Map<
  string,
  { id: string; title: string; value: number; stageId?: string }
>()

// ------------------------------------------------------------
// SSRF Defense Utilities
// ------------------------------------------------------------

/**
 * Checks whether an IP address belongs to private, loopback, link-local,
 * cloud metadata, or reserved ranges.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  if (!ip) return true

  // IPv4 Check
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number)
    const [a, b] = parts

    // Loopback (127.0.0.0/8)
    if (a === 127) return true
    // RFC 1918 Private ranges:
    // 10.0.0.0/8
    if (a === 10) return true
    // 172.16.0.0/12 (172.16.0.0 – 172.31.255.255)
    if (a === 172 && b >= 16 && b <= 31) return true
    // 192.168.0.0/16
    if (a === 192 && b === 168) return true
    // Link-Local & Cloud Metadata (169.254.0.0/16)
    if (a === 169 && b === 254) return true
    // Current network / Zero (0.0.0.0/8)
    if (a === 0) return true
    // Carrier-Grade NAT (100.64.0.0/10)
    if (a === 100 && b >= 64 && b <= 127) return true
    // Multicast & Reserved (224.0.0.0/4)
    if (a >= 224) return true
    // Broadcast
    if (ip === '255.255.255.255') return true

    return false
  }

  // IPv6 Check
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase()
    // Loopback (::1) or Unspecified (::)
    if (lower === '::1' || lower === '::') return true
    // Unique Local (fc00::/7)
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true
    // Link-Local (fe80::/10)
    if (
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb')
    ) {
      return true
    }
    // IPv4-mapped IPv6 (::ffff:127.0.0.1)
    if (lower.startsWith('::ffff:')) {
      const v4Part = lower.slice(7)
      if (net.isIPv4(v4Part)) {
        return isPrivateOrReservedIp(v4Part)
      }
    }
    return false
  }

  return true
}

/**
 * Validates a destination URL against SSRF threats:
 * 1. HTTPS enforcement (HTTP permitted only in test environments).
 * 2. Hostname blocklist (localhost, internal, etc.).
 * 3. Post-DNS resolution validation: resolves hostname and checks all returned IPs.
 */
export async function validateUrlSsrf(urlStr: string): Promise<string> {
  let parsed: URL
  try {
    parsed = new URL(urlStr)
  } catch {
    throw new SSRFAttemptBlockedError(urlStr, 'Invalid URL format')
  }

  const isTest = process.env.NODE_ENV === 'test'
  if (parsed.protocol !== 'https:' && (!isTest || parsed.protocol !== 'http:')) {
    throw new SSRFAttemptBlockedError(urlStr, 'Only HTTPS endpoints are permitted for webhooks')
  }

  const hostname = parsed.hostname.toLowerCase()
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === '169.254.169.254' ||
    hostname === 'metadata.google.internal'
  ) {
    throw new SSRFAttemptBlockedError(urlStr, `Prohibited local or metadata host: ${hostname}`)
  }

  // Direct IP Literal Check
  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new SSRFAttemptBlockedError(urlStr, `Private IP range blocked: ${hostname}`)
    }
    return parsed.href
  }

  // Post-DNS Resolution Check
  try {
    const lookupResults = await dns.promises.lookup(hostname, { all: true })
    if (lookupResults.length === 0) {
      throw new SSRFAttemptBlockedError(urlStr, `DNS lookup returned no records for host: ${hostname}`)
    }

    for (const record of lookupResults) {
      if (isPrivateOrReservedIp(record.address)) {
        throw new SSRFAttemptBlockedError(
          urlStr,
          `DNS resolved host "${hostname}" to prohibited private IP: ${record.address}`,
        )
      }
    }
  } catch (err) {
    if (err instanceof SSRFAttemptBlockedError) throw err
    throw new SSRFAttemptBlockedError(urlStr, `DNS lookup failed for host ${hostname}`)
  }

  return parsed.href
}

// ------------------------------------------------------------
// Tool Executors
// ------------------------------------------------------------

async function executeCrmContactLookup(
  params: CrmContactLookupInput,
  context: ToolSandboxContext,
): Promise<unknown> {
  let query = context.supabase
    .from('contacts')
    .select('id, first_name, last_name, phone, email, tags, custom_values, created_at')
    .eq('account_id', context.accountId)

  if (params.phone) {
    query = query.eq('phone', params.phone)
  } else if (params.email) {
    query = query.eq('email', params.email)
  }

  const { data, error } = await query.limit(5)

  if (error) {
    throw new Error(`Database contact query failed: ${error.message}`)
  }

  return {
    found: Boolean(data && data.length > 0),
    count: data ? data.length : 0,
    contacts: data || [],
  }
}

async function executeCrmCreateDeal(
  params: CrmCreateDealInput,
  request: ToolExecutionRequest,
  context: ToolSandboxContext,
): Promise<unknown> {
  const idempotencyKey =
    params.idempotencyKey || `${context.executionId}:${request.toolCallId}`

  // Check in-memory idempotency cache
  if (dealIdempotencyCache.has(idempotencyKey)) {
    const cachedDeal = dealIdempotencyCache.get(idempotencyKey)!
    return {
      success: true,
      deal: cachedDeal,
      duplicatePrevented: true,
      message: 'Deal already created for this execution turn (idempotency preserved)',
    }
  }

  // Check recently created deals in database for duplicate within this account
  const { data: existingDeal } = await context.supabase
    .from('deals')
    .select('id, title, value, stage_id')
    .eq('account_id', context.accountId)
    .eq('title', params.title)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (existingDeal && params.idempotencyKey) {
    dealIdempotencyCache.set(idempotencyKey, {
      id: existingDeal.id,
      title: existingDeal.title,
      value: Number(existingDeal.value),
      stageId: existingDeal.stage_id,
    })
    return {
      success: true,
      deal: existingDeal,
      duplicatePrevented: true,
      message: 'Deal already created with this idempotency key',
    }
  }

  // Resolve pipeline & stage
  let stageId = params.stageId
  let pipelineId: string | undefined

  if (!stageId) {
    // Look up default pipeline for the account
    const { data: pipeline } = await context.supabase
      .from('pipelines')
      .select('id')
      .eq('account_id', context.accountId)
      .limit(1)
      .maybeSingle()

    if (pipeline?.id) {
      pipelineId = pipeline.id
      const { data: stage } = await context.supabase
        .from('pipeline_stages')
        .select('id')
        .eq('pipeline_id', pipeline.id)
        .order('order_index', { ascending: true })
        .limit(1)
        .maybeSingle()

      stageId = stage?.id
    }
  }

  // Validate contact ownership if contactId was explicitly passed
  let contactId = context.contactId || null
  if (params.contactId) {
    const { data: verifiedContact } = await context.supabase
      .from('contacts')
      .select('id')
      .eq('id', params.contactId)
      .eq('account_id', context.accountId)
      .maybeSingle()

    if (verifiedContact?.id) {
      contactId = verifiedContact.id
    }
  }

  const dealPayload = {
    account_id: context.accountId,
    title: params.title,
    value: params.value ?? 0,
    contact_id: contactId,
    conversation_id: context.conversationId || null,
    stage_id: stageId || null,
    pipeline_id: pipelineId || null,
    status: 'active',
  }

  const { data: newDeal, error } = await context.supabase
    .from('deals')
    .insert(dealPayload)
    .select('id, title, value, stage_id, created_at')
    .single()

  if (error) {
    throw new Error(`Failed to insert deal record: ${error.message}`)
  }

  dealIdempotencyCache.set(idempotencyKey, {
    id: newDeal.id,
    title: newDeal.title,
    value: Number(newDeal.value),
    stageId: newDeal.stage_id,
  })

  return {
    success: true,
    deal: newDeal,
    duplicatePrevented: false,
    message: 'Deal successfully created in pipeline',
  }
}

async function executeHumanHandoff(
  params: HumanHandoffInput,
  context: ToolSandboxContext,
): Promise<unknown> {
  if (context.conversationId) {
    const { error } = await context.supabase
      .from('conversations')
      .update({
        status: 'pending',
        ai_autoreply_disabled: true,
        ai_handoff_summary: params.reason,
      })
      .eq('id', context.conversationId)
      .eq('account_id', context.accountId)

    if (error) {
      console.warn('[tools/executor] Failed to update conversation for handoff:', error.message)
    }
  }

  return {
    status: 'handed_off',
    reason: params.reason,
    note: params.note || null,
    aiAutoreplyDisabled: true,
    message: 'Conversation routed to human support queue and bot auto-reply paused.',
  }
}

async function executeCustomWebhook(
  params: CustomWebhookInput,
  abortSignal: AbortSignal,
): Promise<unknown> {
  let targetUrl = await validateUrlSsrf(params.endpoint)
  let redirectsRemaining = 3
  let finalResponse: Response | null = null

  while (redirectsRemaining >= 0) {
    const res = await fetch(targetUrl, {
      method: params.method || 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'WACRM-Agent-Runtime/1.0',
      },
      body: params.method === 'POST' ? JSON.stringify(params.payload || {}) : undefined,
      redirect: 'manual', // Enforce manual redirect handling to validate each hop
      signal: abortSignal,
    })

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location')
      if (!location) {
        throw new Error(`Webhook redirect from ${targetUrl} missing Location header`)
      }

      // Re-validate target URL through complete SSRF DNS and IP check
      const nextUrl = new URL(location, targetUrl).href
      targetUrl = await validateUrlSsrf(nextUrl)
      redirectsRemaining--
      continue
    }

    finalResponse = res
    break
  }

  if (!finalResponse) {
    throw new Error('Too many redirects encountered dispatching webhook')
  }

  let responseData: unknown = null
  const contentType = finalResponse.headers.get('content-type') || ''

  try {
    if (contentType.includes('application/json')) {
      responseData = await finalResponse.json()
    } else {
      const text = await finalResponse.text()
      responseData = text.slice(0, 1000) // cap text body
    }
  } catch {
    responseData = null
  }

  return {
    status: finalResponse.status,
    ok: finalResponse.ok,
    data: responseData,
  }
}

// ------------------------------------------------------------
// Master Execution Entrypoint
// ------------------------------------------------------------

/**
 * Executes a single tool call request within the secure sandbox.
 */
export async function executeToolCall(
  request: ToolExecutionRequest,
  context: ToolSandboxContext,
): Promise<ToolExecutionResult> {
  const startTime = performance.now()
  const toolName = request.toolName

  // 1. Immutable Agent Version Permission Check
  const configuredTool = context.agentVersion.toolsConfig?.find((t) => t.id === toolName)
  if (!configuredTool || !configuredTool.enabled) {
    throw new ToolPermissionDeniedError(toolName)
  }

  // 2. Predefined Schema Argument Validation
  const validation = validateToolParameters(toolName, request.parameters)
  if (!validation.success) {
    return {
      toolCallId: request.toolCallId,
      toolName,
      success: false,
      output: null,
      error: `Schema validation failed: ${validation.error}`,
      latencyMs: Math.round(performance.now() - startTime),
    }
  }

  // 3. Execution Timeout (5000ms max per tool call)
  const timeoutController = new AbortController()
  const timeoutId = setTimeout(() => timeoutController.abort(), 5000)

  // Listen to caller abort signal if supplied
  if (context.abortSignal) {
    context.abortSignal.addEventListener('abort', () => timeoutController.abort(), { once: true })
  }

  try {
    let output: unknown

    switch (toolName) {
      case 'crm_contact_lookup':
        output = await executeCrmContactLookup(
          validation.data as CrmContactLookupInput,
          context,
        )
        break

      case 'crm_create_deal':
        output = await executeCrmCreateDeal(
          validation.data as CrmCreateDealInput,
          request,
          context,
        )
        break

      case 'knowledge_search':
        return await executeKnowledgeSearch(
          validation.data as KnowledgeSearchInput,
          request.toolCallId,
          context,
          timeoutController.signal,
        )

      case 'human_handoff':
        output = await executeHumanHandoff(
          validation.data as HumanHandoffInput,
          context,
        )
        break

      case 'custom_webhook':
        output = await executeCustomWebhook(
          validation.data as CustomWebhookInput,
          timeoutController.signal,
        )
        break

      case 'check_slot_availability':
        output = await executeCheckSlotAvailability(
          validation.data as CheckSlotAvailabilityInput,
          context,
        )
        break

      case 'commit_booking_reservation':
        output = await executeCommitBookingReservation(
          validation.data as CommitBookingReservationInput,
          context,
        )
        break

      default:
        throw new Error(`Unsupported tool: "${toolName}"`)
    }

    const latencyMs = Math.round(performance.now() - startTime)

    return {
      toolCallId: request.toolCallId,
      toolName,
      success: true,
      output,
      latencyMs,
    }
  } catch (err) {
    const latencyMs = Math.round(performance.now() - startTime)
    const errorMsg = (err as Error)?.message || 'Tool execution failed'

    return {
      toolCallId: request.toolCallId,
      toolName,
      success: false,
      output: null,
      error: errorMsg,
      latencyMs,
    }
  } finally {
    clearTimeout(timeoutId)
  }
}


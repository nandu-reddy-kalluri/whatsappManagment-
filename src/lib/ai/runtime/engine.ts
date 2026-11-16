// ============================================================
// Central Agent Runtime — Central ReAct Orchestration Engine
//
// Coordinates the end-to-end execution of AI agent conversations
// across WhatsApp, Telegram, Inbox, and Workflows.
//
// Key Guarantees:
// 1. Strict Tenant Isolation: Compound account_id passed to all DB operations.
// 2. Multi-Layer Security: Delimiter stripping, prompt injection heuristics,
//    structural boundary framing, and post-execution output secret scrubbing.
// 3. Predefined Tool Execution: Strict schemas, 5000ms sandbox timeouts,
//    SSRF protection, and idempotent CRM operations.
// 4. Safe Financial Telemetry: Real-time turn cost accounting, $0.10 cost ceiling,
//    and fail-safe asynchronous logging to ai_usage_log.
// 5. Autonomous Human Escalation: Detection of human_handoff events with auto-pause.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '../admin-client'
import {
  type RuntimeExecutionInput,
  type RuntimeExecutionResult,
  type ToolExecutionRequest,
  type ToolExecutionResult,
  type StandardToolName,
  type ConversationTurnMessage,
  RuntimeError,
  BudgetExceededError,
  StreamingInterruptedError,
} from './types'
import {
  resolveAgentExecution,
  resolveProviderApiKey,
  extractProviderKeyFromModelId,
} from './resolver'
import {
  recordProviderSuccess,
  recordProviderFailure,
} from '../routing/health'
import {
  reserveTurnBudget,
  reconcileTurnBudget,
} from '../routing/budget'
import {
  sanitizeUntrustedInput,
  scanForInjectionThreats,
  formatUserMessageWithBoundaries,
  getSystemSecurityGuardrails,
  formatToolResultWithBoundaries,
  scrubSensitiveOutput,
} from './safety'
import { loadMemoryContext, formatMemoryForPrompt } from './memory'
import { invokeModelProvider, type ModelInvocationResult } from './client'
import { calculateTurnCost, logRuntimeTelemetry } from './telemetry'
import { executeToolCall, type ToolSandboxContext } from './tools/executor'

export const DEFAULT_EXECUTION_TIMEOUT_MS = 25000
export const DEFAULT_MAX_TOOL_ITERATIONS = 5
export const DEFAULT_COST_CEILING_USD = 0.10

/**
 * Main execution entrypoint for the Central Agent Runtime.
 * Orchestrates multi-tier memory, safety guardrails, ReAct tool execution,
 * financial telemetry, and human escalation.
 */
export async function executeCentralAgentRuntime(
  input: RuntimeExecutionInput,
  db?: SupabaseClient,
): Promise<RuntimeExecutionResult> {
  const turnStartTime = Date.now()
  const supabase = db || supabaseAdmin()
  const executionId = input.executionId || crypto.randomUUID()

  // Enforce overall turn timeout
  const timeoutMs = input.executionTimeoutMs ?? DEFAULT_EXECUTION_TIMEOUT_MS
  const maxIterations = Math.min(
    input.maxToolIterations ?? DEFAULT_MAX_TOOL_ITERATIONS,
    DEFAULT_MAX_TOOL_ITERATIONS,
  )
  const costCeilingUsd = DEFAULT_COST_CEILING_USD

  const turnAbortController = new AbortController()
  const timeoutId = setTimeout(() => {
    turnAbortController.abort(
      new DOMException(
        `Agent execution exceeded global turn timeout (${timeoutMs}ms)`,
        'TimeoutError',
      ),
    )
  }, timeoutMs)

  try {
    // ------------------------------------------------------------
    // Step 1: Resolve Agent & Immutable Version Snapshot
    // ------------------------------------------------------------
    const resolvedContext = await resolveAgentExecution(input, supabase)

    // ------------------------------------------------------------
    // Step 1.5: Atomic Turn Budget Reservation & Pre-Flight Check
    // ------------------------------------------------------------
    const turnBudgetLimit = resolvedContext.routingDecision?.budgetLimitUsd
    const estimatedCostUsd = resolvedContext.routingDecision?.estimatedCostUsd || 0.005

    if (turnBudgetLimit !== undefined && turnBudgetLimit > 0 && estimatedCostUsd > turnBudgetLimit) {
      throw new BudgetExceededError(
        `Estimated turn cost ($${estimatedCostUsd.toFixed(4)}) exceeds turn budget limit ($${turnBudgetLimit.toFixed(4)})`,
        'turn',
        estimatedCostUsd,
        turnBudgetLimit,
      )
    }

    await reserveTurnBudget(supabase, {
      accountId: input.accountId,
      executionId,
      estimatedCostUsd,
      monthlyBudgetUsd: turnBudgetLimit,
    })

    // ------------------------------------------------------------
    // Step 2: Adversarial Defense & Boundary Framing
    // ------------------------------------------------------------
    const sanitizedUserMessage = sanitizeUntrustedInput(input.incomingMessage || '')
    const scanResult = scanForInjectionThreats(input.incomingMessage || '')
    if (scanResult.threatDetected) {
      console.warn(
        `[ai/runtime/engine] Injection threat detected in execution ${executionId}: ${scanResult.flags.join(', ')} (risk: ${scanResult.riskScore})`,
      )
    }
    const framedUserMessage = formatUserMessageWithBoundaries(sanitizedUserMessage)

    // ------------------------------------------------------------
    // Step 3: Reinforce System Security Guardrails
    // ------------------------------------------------------------
    const hydratedSystemPrompt = resolvedContext.systemPrompt
      .replace(/\{\{\s*company_name\s*\}\}/gi, 'LifeCare Multi-Speciality Hospital')
      .replace(/\{\{\s*customer_name\s*\}\}/gi, 'Valued Patient')

    const secureSystemPrompt = getSystemSecurityGuardrails(hydratedSystemPrompt)

    // ------------------------------------------------------------
    // Step 4: Multi-Tier Conversational Memory Retrieval
    // ------------------------------------------------------------
    const memoryContext = await loadMemoryContext(
      supabase,
      {
        accountId: input.accountId,
        conversationId: input.conversationId,
        contactId: input.contactId,
      },
      resolvedContext.memoryType,
    )
    const memoryTurns = formatMemoryForPrompt(memoryContext)

    // Construct the working conversation transcript
    const conversationMessages: ConversationTurnMessage[] = [
      ...memoryTurns,
      { role: 'user', content: framedUserMessage },
    ]

    // ------------------------------------------------------------
    // Step 5: Multi-Turn ReAct Tool Execution Loop
    // ------------------------------------------------------------
    let accumulatedPromptTokens = 0
    let accumulatedCompletionTokens = 0
    let accumulatedCostUsd = 0
    const toolCallsExecuted: ToolExecutionResult[] = []
    let handoffTriggered = false
    let handoffReason: string | undefined
    let rawReplyText = ''

    const enabledToolNames: StandardToolName[] = (resolvedContext.toolsConfig || [])
      .filter((t) => t.enabled)
      .map((t) => t.id as StandardToolName)

    for (let iteration = 0; iteration < maxIterations; iteration++) {

      // Check timeout and cost ceiling
      if (turnAbortController.signal.aborted) {
        break
      }
      if (accumulatedCostUsd >= costCeilingUsd) {
        console.warn(
          `[ai/runtime/engine] Execution ${executionId} reached cost ceiling ($${accumulatedCostUsd.toFixed(4)} >= $${costCeilingUsd.toFixed(2)}). Terminating tool loop.`,
        )
        break
      }

      // ------------------------------------------------------------
      // Invoke Model Provider with Autonomous Outage Fallback (ROUT-02)
      // ------------------------------------------------------------
      let invocation: ModelInvocationResult | null = null
      let activeProviderKey = resolvedContext.providerKey
      let activeModelId = resolvedContext.modelId
      let activeApiKey = resolvedContext.decryptedApiKey

      const fallbackCandidates = [
        { modelId: activeModelId, providerKey: activeProviderKey, apiKey: activeApiKey },
        ...(resolvedContext.fallbackChain || []).map((mId) => ({
          modelId: mId,
          providerKey: extractProviderKeyFromModelId(mId),
          apiKey: null as string | null,
        })),
      ]

      let invocationSuccess = false
      let lastInvocationError: unknown = null

      for (let i = 0; i < fallbackCandidates.length; i++) {
        const candidate = fallbackCandidates[i]
        const remainingMs = Math.max(1000, timeoutMs - (Date.now() - turnStartTime))

        // Ensure fallback candidate does not exceed turn budget limit
        if (turnBudgetLimit !== undefined && turnBudgetLimit > 0 && i > 0) {
          const candCost = await calculateTurnCost(candidate.modelId, 500, 300, supabase).catch(() => 0)
          if (candCost > turnBudgetLimit) {
            console.warn(
              `[ai/runtime/engine] Skipping fallback candidate "${candidate.modelId}" because estimated cost ($${candCost.toFixed(4)}) exceeds turn budget limit ($${turnBudgetLimit.toFixed(4)})`,
            )
            continue
          }
        }

        let candApiKey = candidate.apiKey
        if (candApiKey === null) {
          candApiKey = await resolveProviderApiKey(supabase, input.accountId, candidate.providerKey)
        }
        if (candApiKey === null) {
          continue
        }

        let streamedTokensThisCall = 0
        const tokenWrapper = input.onToken
          ? (token: string) => {
              streamedTokensThisCall++
              input.onToken?.(token)
            }
          : undefined

        const callStartTime = Date.now()
        try {
          invocation = await invokeModelProvider({
            providerKey: candidate.providerKey,
            modelId: candidate.modelId,
            apiKey: candApiKey,
            systemPrompt: secureSystemPrompt,
            messages: conversationMessages,
            tools: enabledToolNames.length > 0 ? enabledToolNames : undefined,
            agentVersion: resolvedContext.version,
            temperature: resolvedContext.temperature,
            maxTokens: resolvedContext.maxTokens,
            timeoutMs: remainingMs,
            signal: turnAbortController.signal,
            onToken: tokenWrapper,
          })

          // Record provider success
          recordProviderSuccess(
            supabase,
            input.accountId,
            candidate.providerKey,
            invocation.latencyMs,
          ).catch(() => {})

          // If fallback model succeeded, update runtime context
          if (i > 0) {
            activeModelId = candidate.modelId
            activeProviderKey = candidate.providerKey
            activeApiKey = candApiKey
            resolvedContext.fallbackApplied = true
            resolvedContext.modelId = candidate.modelId
            resolvedContext.providerKey = candidate.providerKey
            resolvedContext.decryptedApiKey = candApiKey
          }

          invocationSuccess = true
          break
        } catch (err: unknown) {
          lastInvocationError = err
          const callLatencyMs = Date.now() - callStartTime
          const errObj = err as { status?: number; name?: string; code?: string; message?: string }
          const isRateLimit = errObj?.status === 429 || errObj?.name === 'ProviderRateLimitError'
          const isOutage =
            (errObj?.status && errObj.status >= 500) ||
            errObj?.name === 'ProviderOutageError' ||
            errObj?.code === 'provider_outage' ||
            errObj?.code === 'provider_rate_limited'

          // Record provider failure telemetry for circuit breaker
          recordProviderFailure(
            supabase,
            input.accountId,
            candidate.providerKey,
            errObj?.message || 'Provider invocation error',
            callLatencyMs,
          ).catch(() => {})

          // If tokens were already streamed to user, never append a fallback model's answer!
          if (streamedTokensThisCall > 0) {
            throw new StreamingInterruptedError(
              `Streaming output interrupted after ${streamedTokensThisCall} tokens were emitted; aborted to prevent response splicing`,
              streamedTokensThisCall,
            )
          }

          // If error is not a transient rate-limit or outage, do not attempt further fallback
          if (!isRateLimit && !isOutage) {
            throw err
          }
        }
      }

      if (!invocationSuccess || !invocation) {
        throw (
          lastInvocationError ||
          new RuntimeError('Model invocation failed', 'model_invocation_failed', 500)
        )
      }

      // Accumulate token usage
      accumulatedPromptTokens += invocation.usage.promptTokens
      accumulatedCompletionTokens += invocation.usage.completionTokens

      // Calculate and accumulate financial cost
      const turnCost = await calculateTurnCost(
        resolvedContext.modelId,
        invocation.usage.promptTokens,
        invocation.usage.completionTokens,
        supabase,
      )
      accumulatedCostUsd += turnCost

      // Handle Model Tool Calling
      if (invocation.toolCalls && invocation.toolCalls.length > 0) {
        if (invocation.text) {
          rawReplyText = invocation.text
        }

        // Append assistant tool-calling intent to conversation turn history
        conversationMessages.push({
          role: 'assistant',
          content: invocation.text || '',
          toolCalls: invocation.toolCalls,
        })

        // Execute each requested tool call within isolated sandbox
        for (const tc of invocation.toolCalls) {
          // Check cost ceiling before executing next tool
          if (accumulatedCostUsd >= costCeilingUsd || turnAbortController.signal.aborted) {
            break
          }

          const toolReq: ToolExecutionRequest = {
            toolCallId: tc.id,
            toolName: tc.name,
            parameters: tc.arguments,
          }

          const sandboxContext: ToolSandboxContext = {
            accountId: input.accountId,
            agentVersion: resolvedContext.version,
            executionId,
            conversationId: input.conversationId,
            contactId: input.contactId,
            supabase,
            abortSignal: turnAbortController.signal,
          }

          const toolResult = await executeToolCall(toolReq, sandboxContext)
          toolCallsExecuted.push(toolResult)

          // Detect human handoff escalation
          if (tc.name === 'human_handoff') {
            handoffTriggered = true
            const reasonArg = tc.arguments?.reason
            handoffReason =
              typeof reasonArg === 'string'
                ? reasonArg
                : (toolResult.output as Record<string, unknown>)?.reason as string ||
                  'Human support escalation requested by agent'
          }

          // Format tool result with structural XML boundary framing
          const formattedResult = formatToolResultWithBoundaries(
            tc.name,
            toolResult.output ?? toolResult.error,
          )

          conversationMessages.push({
            role: 'tool',
            name: tc.name,
            toolCallId: tc.id,
            content: formattedResult,
          })

          if (handoffTriggered) {
            break
          }
        }

        // If human handoff was executed or cost ceiling reached, terminate tool loop
        if (handoffTriggered || accumulatedCostUsd >= costCeilingUsd) {
          break
        }
      } else {
        // Model provided final text reply with no further tool calls
        rawReplyText = invocation.text
        break
      }
    }

    // ------------------------------------------------------------
    // Step 6: Post-Execution Secret & Credential Scrubbing
    // ------------------------------------------------------------
    if (!rawReplyText && handoffTriggered) {
      rawReplyText =
        'I have routed this conversation to a human support agent who will follow up with you shortly.'
    } else if (!rawReplyText) {
      rawReplyText = 'I have processed your request.'
    }

    const finalReplyText = scrubSensitiveOutput(rawReplyText)
    const totalLatencyMs = Date.now() - turnStartTime
    const totalTokens = accumulatedPromptTokens + accumulatedCompletionTokens

    // ------------------------------------------------------------
    // Step 7: Fire-and-Forget Non-Blocking Telemetry Logging
    // ------------------------------------------------------------
    logRuntimeTelemetry(
      {
        accountId: input.accountId,
        executionId,
        agentId: resolvedContext.isSynthetic ? null : resolvedContext.agent.id,
        agentVersionId: resolvedContext.isSynthetic ? null : resolvedContext.version.id,
        conversationId: input.conversationId,
        providerKey: resolvedContext.providerKey,
        modelId: resolvedContext.modelId,
        promptTokens: accumulatedPromptTokens,
        completionTokens: accumulatedCompletionTokens,
        latencyMs: totalLatencyMs,
        costUsd: accumulatedCostUsd,
      },
      supabase,
    ).catch((telemetryError) => {
      console.warn(
        `[ai/runtime/engine] Failed to asynchronously persist telemetry for execution ${executionId}:`,
        telemetryError,
      )
    })

    // ------------------------------------------------------------
    // Step 8: Reconcile Turn Budget & Return RuntimeExecutionResult
    // ------------------------------------------------------------
    await reconcileTurnBudget(supabase, {
      accountId: input.accountId,
      executionId,
      actualCostUsd: accumulatedCostUsd,
      status: 'reconciled',
    }).catch(() => {})

    return {
      executionId,
      replyText: finalReplyText,
      agentId: resolvedContext.agent.id,
      agentVersionId: resolvedContext.version.id,
      versionNumber: resolvedContext.version.versionNumber,
      modelId: resolvedContext.modelId,
      providerKey: resolvedContext.providerKey,
      latencyMs: totalLatencyMs,
      promptTokens: accumulatedPromptTokens,
      completionTokens: accumulatedCompletionTokens,
      totalTokens,
      costUsd: Number(accumulatedCostUsd.toFixed(6)),
      toolCallsExecuted,
      handoffTriggered,
      handoffReason,
      fallbackApplied: resolvedContext.fallbackApplied,
    }
  } catch (err) {
    // Release budget reservation on error/failure
    await reconcileTurnBudget(supabase, {
      accountId: input.accountId,
      executionId,
      status: 'released',
    }).catch(() => {})
    throw err
  } finally {
    clearTimeout(timeoutId)
  }
}

// ============================================================
// Smart Model Routing — Task Classifier
//
// Classifies incoming user conversational turns into granular task types:
// - `multimodal`: Vision, image understanding, document inspection.
// - `coding`: Programming, syntax generation, debugging, refactoring, SQL.
// - `reasoning`: Mathematical proofs, algorithmic logic, deep architectural analysis.
// - `data_extraction`: JSON schema extraction, entity extraction, tabular parsing.
// - `fast_reply`: Trivial conversational turns, acknowledgements, greetings.
// - `general_chat`: Standard open-ended dialogue, customer inquiry, knowledge QA.
//
// Key Guarantees:
// 1. Zero-eval, deterministic regex & heuristic classification.
// 2. Sub-millisecond execution (< 0.5ms) with no external network calls.
// 3. Normalized confidence score and feature detection telemetry.
// ============================================================

import type { RoutingTaskType } from './types'

export interface ClassificationResult {
  taskType: RoutingTaskType
  confidence: number // 0.0 to 1.0
  detectedFeatures: string[]
}

const MULTIMODAL_PATTERNS = [
  /\b(image|screenshot|photo|diagram|chart|picture|attached file|attached image)\b/i,
  /\b(look at this image|read this chart|ocr|visual|inspect the image)\b/i,
]

const CODE_PATTERNS = [
  /```[\s\S]*?```/, // Fenced code blocks
  /`[^`\n]{3,}`/, // Inline backtick tokens
  /\b(function|const|let|var|class|interface|type|def|return|import|export|from|python|typescript|javascript|golang|rust)\b/i,
  /\b(SELECT|INSERT|UPDATE|DELETE|FROM|WHERE|JOIN|GROUP BY|ORDER BY|SQL)\b/i,
  /\b(console\.log|println|printf|print\(|assert|throw new)\b/,
  /\b(<div>|<html|<script|npm install|git commit|curl -X)\b/i,
  /\b(stack trace|syntax error|nullpointerexception|typeerror|segmentation fault)\b/i,
  /\b(write a (python|javascript|typescript|sql|bash)?\s*(function|script|query|code|program))\b/i,
]

const DATA_EXTRACTION_PATTERNS = [
  /\b(extract|parse|convert to json|output as json|format as json|return json)\b/i,
  /\b(json schema|key-value pairs|csv format|structured output)\b/i,
  /\b(fill in the fields|extract the following entities|regex pattern)\b/i,
  /\{\s*["'][a-zA-Z0-9_]+["']\s*:/, // JSON literal fragment
]

const REASONING_PATTERNS = [
  /\b(solve|calculate|equation|integral|derivative|theorem|proof|hypothesize)\b/i,
  /\b(step[- ]by[- ]step|reason through|think through|first principle)\b/i,
  /\b(logical deduction|syllogism|counterexample|trade-off analysis)\b/i,
  /\b(multi-criteria|algorithmic complexity|big[- ]o notation)\b/i,
  /\b\d+\s*[\+\-\*\/\^]\s*\d+\b/, // Inline arithmetic expression e.g. "124 * 58"
]

const FAST_REPLY_PATTERNS = [
  /^(hi|hello|hey|hola|bonjour|good (morning|afternoon|evening)|yo|howdy)[!.]*$/i,
  /^(thanks|thank you|ok thanks|ok|okay|sure|got it|sounds good|cool|yes|no|yep|nope)[!.]*$/i,
  /^(ok(ay)?\s*(thanks|thank you)?)[!.]*$/i,
  /^(bye|goodbye|see you|cya)[!.]*$/i,
  /^(who are you|what can you do|help)[?!.]*$/i,
]

/**
 * Classifies an incoming message into a task category with detected features.
 */
export function classifyTask(
  message?: string,
  options?: {
    hasVisionAttachment?: boolean
    requiresTools?: boolean
  },
): ClassificationResult {
  const trimmed = (message || '').trim()
  const detectedFeatures: string[] = []

  // 1. Multimodal / Vision
  let multimodalMatch = false
  if (options?.hasVisionAttachment) {
    multimodalMatch = true
    detectedFeatures.push('attachment:image_or_multimodal')
  } else {
    for (const pat of MULTIMODAL_PATTERNS) {
      if (pat.test(trimmed)) {
        multimodalMatch = true
        detectedFeatures.push(`multimodal:${pat.source.slice(0, 20)}`)
        break
      }
    }
  }

  if (multimodalMatch) {
    return {
      taskType: 'multimodal',
      confidence: 0.95,
      detectedFeatures,
    }
  }

  // 2. Fast Reply / Greeting (short message check)
  if (trimmed.length > 0 && trimmed.length <= 40) {
    for (const pat of FAST_REPLY_PATTERNS) {
      if (pat.test(trimmed)) {
        return {
          taskType: 'fast_reply',
          confidence: 0.95,
          detectedFeatures: ['pattern:greeting_or_acknowledgement', 'length:short'],
        }
      }
    }
  }

  // 3. Coding detection
  let codeMatchCount = 0
  for (const pat of CODE_PATTERNS) {
    if (pat.test(trimmed)) {
      codeMatchCount += 1
      detectedFeatures.push(`code:${pat.source.slice(0, 20)}`)
    }
  }

  const isExplicitCodingInstruction =
    /\b(write|create|implement|debug|refactor)\b.*\b(function|script|code|sql|query|program)\b/i.test(
      trimmed,
    )

  if (codeMatchCount >= 2 || /```[\s\S]*?```/.test(trimmed) || isExplicitCodingInstruction) {
    return {
      taskType: 'coding',
      confidence: Math.min(0.98, 0.75 + codeMatchCount * 0.08),
      detectedFeatures,
    }
  }

  // 4. Data Extraction detection
  let extractMatchCount = 0
  for (const pat of DATA_EXTRACTION_PATTERNS) {
    if (pat.test(trimmed)) {
      extractMatchCount += 1
      detectedFeatures.push(`extract:${pat.source.slice(0, 20)}`)
    }
  }
  if (extractMatchCount >= 1) {
    return {
      taskType: 'data_extraction',
      confidence: Math.min(0.95, 0.70 + extractMatchCount * 0.12),
      detectedFeatures,
    }
  }

  // 5. Reasoning / Deep Analysis detection
  let reasoningMatchCount = 0
  for (const pat of REASONING_PATTERNS) {
    if (pat.test(trimmed)) {
      reasoningMatchCount += 1
      detectedFeatures.push(`reasoning:${pat.source.slice(0, 20)}`)
    }
  }
  if (reasoningMatchCount >= 1 || (codeMatchCount === 1 && trimmed.length > 300)) {
    return {
      taskType: 'reasoning',
      confidence: Math.min(0.95, 0.65 + reasoningMatchCount * 0.15),
      detectedFeatures,
    }
  }

  // 6. Default to General Chat
  return {
    taskType: 'general_chat',
    confidence: 0.80,
    detectedFeatures: ['fallback:general_chat'],
  }
}

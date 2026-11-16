// ============================================================
// Smart Model Routing — Multi-Criteria Evaluator & Ranker
//
// Computes normalized multi-dimensional scores across:
// - Cost efficiency (estimated cost in USD from model_pricing)
// - Latency efficiency (benchmark wall-clock latency)
// - Quality tier (1-5 baseline capabilities & model category)
//
// Applies weighting algorithms for all supported strategies (ROUT-01):
// - `lowest_cost`: Heavily weights lowest USD per turn.
// - `fastest_response`: Heavily weights lowest latency (LPU / lightweight).
// - `quality_preferred`: Heavily weights frontier reasoning/coding capabilities.
// - `balanced`: Multi-factor balanced weighting.
// - `task_specific`: Dynamically tunes weights based on detected task complexity.
// - `explicit`: Validates pinned model and constructs ordered fallback chain.
// ============================================================

import type {
  CandidateEvaluation,
  RoutingStrategy,
  RoutingTaskType,
} from './types'

export interface EvaluateCandidatesInput {
  candidates: CandidateEvaluation[]
  strategy: RoutingStrategy
  taskType: RoutingTaskType
  pinnedModelId?: string
}

export interface EvaluatedCandidatesResult {
  rankedCandidates: CandidateEvaluation[]
  topCandidate: CandidateEvaluation | null
  decisionReason: string
}

/**
 * Normalizes an array of candidate evaluations and calculates multi-criteria
 * weighted scores.
 */
export function evaluateAndRankCandidates(
  input: EvaluateCandidatesInput,
): EvaluatedCandidatesResult {
  const { candidates, strategy, taskType, pinnedModelId } = input

  if (candidates.length === 0) {
    return {
      rankedCandidates: [],
      topCandidate: null,
      decisionReason: 'No connected and capable AI models satisfied the criteria for this request.',
    }
  }

  // 1. Min/Max ranges for normalization
  let minCost = Infinity
  let maxCost = -Infinity
  let minLatency = Infinity
  let maxLatency = -Infinity

  for (const c of candidates) {
    if (c.estimatedCostUsd < minCost) minCost = c.estimatedCostUsd
    if (c.estimatedCostUsd > maxCost) maxCost = c.estimatedCostUsd
    if (c.estimatedLatencyMs < minLatency) minLatency = c.estimatedLatencyMs
    if (c.estimatedLatencyMs > maxLatency) maxLatency = c.estimatedLatencyMs
  }

  // Cost spread delta
  const costDelta = maxCost > minCost ? maxCost - minCost : 1
  const latencyDelta = maxLatency > minLatency ? maxLatency - minLatency : 1

  // 2. Determine Strategy Weights
  let weightCost = 0.40
  let weightLatency = 0.25
  let weightQuality = 0.35

  switch (strategy) {
    case 'lowest_cost':
      weightCost = 0.85
      weightLatency = 0.10
      weightQuality = 0.05
      break

    case 'fastest_response':
      weightCost = 0.10
      weightLatency = 0.85
      weightQuality = 0.05
      break

    case 'quality_preferred':
      weightCost = 0.05
      weightLatency = 0.10
      weightQuality = 0.85
      break

    case 'balanced':
      weightCost = 0.40
      weightLatency = 0.25
      weightQuality = 0.35
      break

    case 'task_specific':
      switch (taskType) {
        case 'coding':
          weightCost = 0.15
          weightLatency = 0.15
          weightQuality = 0.70
          break
        case 'reasoning':
          weightCost = 0.10
          weightLatency = 0.10
          weightQuality = 0.80
          break
        case 'fast_reply':
          weightCost = 0.30
          weightLatency = 0.65
          weightQuality = 0.05
          break
        case 'data_extraction':
          weightCost = 0.35
          weightLatency = 0.20
          weightQuality = 0.45
          break
        case 'multimodal':
          weightCost = 0.20
          weightLatency = 0.15
          weightQuality = 0.65
          break
        case 'general_chat':
        default:
          weightCost = 0.45
          weightLatency = 0.25
          weightQuality = 0.30
          break
      }
      break

    case 'explicit':
      // Handled separately below
      break
  }

  // 3. Compute Normalized Scores
  const evaluated: CandidateEvaluation[] = candidates.map((candidate) => {
    // costScore: 1.0 = free or lowest cost, 0.0 = highest cost
    const costScore = maxCost === minCost
      ? 1.0
      : Math.max(0, Math.min(1, 1.0 - ((candidate.estimatedCostUsd - minCost) / costDelta)))

    // latencyScore: 1.0 = lowest latency, 0.0 = highest latency
    const latencyScore = maxLatency === minLatency
      ? 1.0
      : Math.max(0, Math.min(1, 1.0 - ((candidate.estimatedLatencyMs - minLatency) / latencyDelta)))

    // qualityScore: Normalized 1-5 tier to 0.0-1.0
    const qualityScore = Math.max(0, Math.min(1, (candidate.qualityTier - 1) / 4.0))

    // Task affinity bonus
    let taskBonus = 0.0
    if (strategy === 'task_specific') {
      if (taskType === 'coding' && candidate.category === 'coding') taskBonus += 0.10
      if (taskType === 'reasoning' && candidate.category === 'reasoning') taskBonus += 0.15
      if (taskType === 'fast_reply' && (candidate.category === 'fast_lightweight' || candidate.providerKey === 'groq')) taskBonus += 0.15
    }

    // Explicit override bonus
    if (strategy === 'explicit' && pinnedModelId && candidate.modelId.toLowerCase() === pinnedModelId.toLowerCase()) {
      taskBonus += 10.0 // Ensure pinned model is guaranteed rank 1
    }

    const totalScore = (weightCost * costScore) + (weightLatency * latencyScore) + (weightQuality * qualityScore) + taskBonus

    return {
      ...candidate,
      costScore: Number(costScore.toFixed(4)),
      latencyScore: Number(latencyScore.toFixed(4)),
      qualityScore: Number(qualityScore.toFixed(4)),
      totalScore: Number(totalScore.toFixed(4)),
    }
  })

  // 4. Sort Candidates Descending by Total Score
  evaluated.sort((a, b) => b.totalScore - a.totalScore)

  const topCandidate = evaluated[0] || null

  // 5. Generate Structured Decision Reason (ROUT-03)
  let decisionReason = ''
  if (!topCandidate) {
    decisionReason = 'No candidate models could be evaluated.'
  } else if (strategy === 'explicit' && pinnedModelId) {
    decisionReason = `Selected explicitly configured model "${topCandidate.modelName}" (${topCandidate.modelId}) via provider "${topCandidate.providerKey}".`
  } else if (strategy === 'lowest_cost') {
    decisionReason = `Selected "${topCandidate.modelName}" (${topCandidate.modelId}) under "lowest_cost" policy (est. $${topCandidate.estimatedCostUsd.toFixed(6)}/turn, quality tier ${topCandidate.qualityTier}/5).`
  } else if (strategy === 'fastest_response') {
    decisionReason = `Selected "${topCandidate.modelName}" (${topCandidate.modelId}) under "fastest_response" policy (est. ${topCandidate.estimatedLatencyMs}ms latency via ${topCandidate.providerKey}).`
  } else if (strategy === 'quality_preferred') {
    decisionReason = `Selected frontier tier model "${topCandidate.modelName}" (${topCandidate.modelId}) under "quality_preferred" policy (quality tier ${topCandidate.qualityTier}/5).`
  } else if (strategy === 'task_specific') {
    decisionReason = `Classified task as "${taskType}" and selected optimal model "${topCandidate.modelName}" (${topCandidate.modelId}) with score ${topCandidate.totalScore}.`
  } else {
    decisionReason = `Selected "${topCandidate.modelName}" (${topCandidate.modelId}) under "balanced" policy (score: ${topCandidate.totalScore}, est. $${topCandidate.estimatedCostUsd.toFixed(6)}, ${topCandidate.estimatedLatencyMs}ms).`
  }

  return {
    rankedCandidates: evaluated,
    topCandidate,
    decisionReason,
  }
}


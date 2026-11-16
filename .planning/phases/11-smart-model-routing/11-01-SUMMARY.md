# Plan 11-01 Summary: Smart Model Router Policy Engine, Capability Matcher & Task Classifier

**Phase:** 11 — Smart Model Routing and Advanced AI  
**Plan:** 11-01  
**Status:** Completed & Accepted  
**Requirements Covered:** ROUT-01, ROUT-02 (part 1)  

---

## 1. Executive Overview
Plan 11-01 delivers the foundational Smart Model Routing subsystem for WACRM, enabling autonomous and policy-guided AI model selection across 8 supported LLM providers. The router evaluates incoming conversational tasks, filters models against tenant-specific credentials and capability constraints, estimates token costs from official pricing data, and ranks candidate models using multi-criteria weighted scoring.

---

## 2. Key Modules Delivered

### 2.1 Additive Schema Migration
- **`supabase/migrations/069_smart_model_routing.sql`**:
  - `ai_routing_policies`: Account-level routing preferences (`lowest_cost`, `fastest_response`, `quality_preferred`, `balanced`, `task_specific`), per-turn budget limit (default \$0.10), monthly budget cap (\$100.00), fallback enabled flag, allowed/disabled model lists, and preferred providers.
  - `ai_routing_decisions`: Structured decision audit log tracking evaluated candidates, selection reasons, latency, estimated costs, and fallback chains.
  - `ai_provider_health`: Provider reliability, circuit-breaker status (`healthy`, `degraded`, `unhealthy`), failure counts, cooldown timestamps, and EMA latency tracking.
  - Strict RLS policies enforcing `is_account_member(account_id, 'admin')`.

### 2.2 Domain Types & Heuristic Classifier
- **`src/lib/ai/routing/types.ts`**: Complete domain contracts for routing strategies, task categories (`coding`, `reasoning`, `data_extraction`, `fast_reply`, `multimodal`, `general_chat`), capability requirements, candidate evaluations, and policies.
- **`src/lib/ai/routing/classifier.ts`**: Sub-millisecond (< 0.5ms), zero-eval deterministic task classifier detecting intent, code fences, SQL syntax, mathematical equations, JSON extraction requests, short acknowledgements, and vision/multimodal requirements.

### 2.3 Capability Matcher & Filtering Engine
- **`src/lib/ai/routing/matcher.ts`**: Filters all models from the centralized Model Catalog:
  - Verifies required capabilities (`supportsTools`, `supportsVision`, `supportsStreaming`, `supportsStructuredOutput`).
  - Verifies context window capacity for prompt and expected completion tokens.
  - Validates tenant provider connectivity and active credentials in `ai_providers` & `ai_provider_credentials`.
  - Excludes providers whose circuit breakers are currently open (`unhealthy`).
  - Enforces per-turn budget ceilings against certified pricing from `current_model_pricing`.

### 2.4 Multi-Criteria Scoring & Ranking
- **`src/lib/ai/routing/evaluator.ts`**:
  - Min/max normalizer across cost, latency, and quality tiers (1–5).
  - Mathematical weighting algorithms for:
    - `lowest_cost`: Heavily weights lowest USD per turn (0.85).
    - `fastest_response`: Heavily weights lowest latency (0.85).
    - `quality_preferred`: Heavily weights frontier reasoning/coding capabilities (0.85).
    - `balanced`: Optimal Pareto trade-off (Cost 0.40, Latency 0.25, Quality 0.35).
    - `task_specific`: Dynamically tunes weights based on detected complexity with task-category affinity bonuses.
    - `explicit`: Respects pinned model while computing diverse multi-provider fallback chains.

### 2.5 Policy Router Orchestrator
- **`src/lib/ai/routing/router.ts`**: Top-level entrypoint `routeModelSelection()` integrating policy retrieval, task classification, healthy provider discovery, capability matching, scoring, and fallback chain construction.

---

## 3. Verification & Acceptance
- Unit test suite in `src/lib/ai/routing/router.test.ts` (14 passing tests):
  - Verified deterministic classification across coding, reasoning, extraction, greetings, and multimodal turns.
  - Verified exact ranking behavior for `lowest_cost`, `fastest_response`, `quality_preferred`, and `explicit`.
  - Verified capability rejection when vision is required and models lack vision support.


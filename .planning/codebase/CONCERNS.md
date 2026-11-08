---
last_mapped_commit: c81299d1488aac02fa584f68d97c2524c1e7a661
last_mapped_at: 2026-11-08
---
# Technical Debt & Codebase Concerns

**Analysis Date:** 2026-11-08

## Overview

While the WACRM foundation is robust and includes 158 passing test suites with strong security conventions, several structural gaps exist between the current implementation and the comprehensive vision set forth in the Master PRD.

## High-Priority Concerns & Architectural Gaps

### 1. Single-Agent vs. Multi-Agent Paradigm
- **Current State:** WACRM was designed with a single account-wide AI assistant configuration stored in `ai_reply_config` (`provider`, `model`, `systemPrompt`, `apiKey`, etc.).
- **Requirement:** The Master PRD mandates a full **AI Agent Builder** supporting multiple distinct agents per account, version pinning (`agent_versions`), agent categories, custom tools, and specific channel assignments.
- **Action Required:** Design an agent entity layer that cleanly supersedes or generalizes `ai_reply_config` without breaking existing auto-reply behavior.

### 2. Provider Abstraction Depth
- **Current State:** Direct provider adapters exist for OpenAI, Anthropic, and generic OpenAI-compatible REST endpoints.
- **Requirement:** Support for Google Gemini, DeepSeek, Mistral, xAI, Cohere, Groq, Together AI, LiteLLM / Vercel AI SDK abstraction, and structured tool calling.
- **Action Required:** Evaluate whether to adopt an abstraction library (such as Vercel AI SDK or an extensible unified provider layer) while preserving the existing working OpenAI/Anthropic paths.

### 3. Background Job Execution & Baileys Isolation
- **Current State:** WACRM uses standard Next.js Route Handlers and an optional webhook-based cron endpoint (`/api/automations/cron`) for delays. Long-running or persistent tasks (like Baileys WebSocket sessions) cannot run safely inside serverless Route Handlers.
- **Requirement:** Dedicated long-lived worker process for Baileys WhatsApp Web sessions, media transcription pipelines, and scheduled workflows.
- **Action Required:** Implement a PostgreSQL-backed job runner or separate worker process as outlined in PRD Section 13.2 & 22.4.

### 4. Knowledge Base & Document Pipeline
- **Current State:** Knowledge base currently ingests plaintext/snippets with basic chunking and OpenAI `text-embedding-3-small`.
- **Requirement:** Support for multi-format document extraction (PDF, DOCX, CSV, TXT, Markdown), collections, configurable chunking strategies, hybrid search, and RAG evaluation datasets.
- **Action Required:** Build a dedicated document ingestion pipeline with status tracking.

### 5. Multi-Channel Support (Telegram)
- **Current State:** Strictly WhatsApp Business Cloud API.
- **Requirement:** Telegram Bot API and unified channel adapter architecture where both WhatsApp (Cloud + Baileys) and Telegram route through the Central Agent Runtime.
- **Action Required:** Build channel abstraction layer with shared conversation mapping.

### 6. WhatsApp 24-Hour Messaging Window Enforcement
- **Current State:** Basic message sending; outbound freeform messages outside the 24-hour customer care window are rejected by Meta API at send time.
- **Requirement:** Pre-send validation of customer service window and automatic fallback to approved message templates.

## Fragile Areas & Technical Debt

- **Package Overrides:** `package.json` contains numerous npm package overrides (e.g., `postcss`, `sharp`, `@modelcontextprotocol/sdk`, `hono`, `nanoid`) to resolve dependency conflicts. Any dependency upgrade must be tested against these overrides.
- **Database Migrations:** 59 sequential migrations exist. New entities must strictly be added via migration `060_*.sql` and up without modifying previous migration files.

---
*Concerns analysis: 2026-11-08*

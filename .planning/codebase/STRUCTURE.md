---
last_mapped_commit: c81299d1488aac02fa584f68d97c2524c1e7a661
last_mapped_at: 2026-11-08
---
# Directory Structure

**Analysis Date:** 2026-11-08

## Overview

The repository follows standard Next.js App Router conventions with strong domain modularity under `src/`.

```
wacrm/
├── .github/                 # GitHub Actions workflows and CI configurations
├── docs/                    # Architecture, setup, and troubleshooting documentation
├── mcp-server/              # Standalone Model Context Protocol (MCP) server
├── messages/                # Translation catalogues (en.json, es.json, etc.)
├── public/                  # Static assets and icons
├── src/                     # Core application source
│   ├── app/                 # Next.js App Router routes and pages
│   │   ├── (auth)/          # Authentication routes (login, signup, forgot-password)
│   │   ├── (dashboard)/     # Authenticated dashboard views
│   │   │   ├── agents/      # AI Agent playground, setup, and usage view
│   │   │   ├── automations/ # Rule-based trigger/action automations
│   │   │   ├── broadcasts/  # Bulk WhatsApp campaign manager
│   │   │   ├── contacts/    # CRM contacts and customer profiles
│   │   │   ├── dashboard/   # Metrics and analytics overview
│   │   │   ├── flows/       # Drag-and-drop visual workflow builder
│   │   │   ├── inbox/       # Unified WhatsApp conversation inbox
│   │   │   ├── pipelines/   # CRM sales pipeline Kanban board
│   │   │   └── settings/    # Account, WhatsApp, AI, and team settings
│   │   ├── api/             # API Route Handlers
│   │   │   ├── ai/          # AI endpoints (draft, autoreply, knowledge, playground)
│   │   │   ├── automations/ # Automations API and cron pinger
│   │   │   ├── contacts/    # Contact management API
│   │   │   ├── flows/       # Flow execution and definition API
│   │   │   ├── v1/          # Versioned external public API
│   │   │   └── whatsapp/    # Webhook, message sending, media proxy, templates
│   │   ├── auth/            # Auth callback routes
│   │   └── join/            # Team invitation acceptance
│   ├── components/          # Reusable UI components
│   │   ├── agents/          # AI playground and usage cards
│   │   ├── automations/     # Automation rule editors
│   │   ├── contacts/        # Contact tables and profile dialogs
│   │   ├── dashboard/       # Metric cards and chart components
│   │   ├── flows/           # XYFlow canvas, custom nodes, validation panel
│   │   ├── inbox/           # Chat window, message bubbles, media renderers
│   │   ├── pipelines/       # Kanban columns and deal cards
│   │   ├── settings/        # WhatsApp and AI configuration panels
│   │   └── ui/              # Shadcn primitive components (button, dialog, input, etc.)
│   ├── hooks/               # Custom React client hooks (use-auth, use-toast, etc.)
│   ├── i18n/                # Next-intl routing and request configuration
│   ├── lib/                 # Backend business logic and utilities
│   │   ├── ai/              # AI providers, embeddings, knowledge RAG, context synthesis
│   │   ├── automations/     # Automation engine and trigger evaluation
│   │   ├── contacts/        # CRM contact mutations and queries
│   │   ├── conversations/   # Chat thread persistence and message handlers
│   │   ├── flows/           # Visual flow execution engine, layout, and validation
│   │   ├── supabase/        # Supabase client creators (server, client, admin)
│   │   └── whatsapp/        # Meta Graph API client, encryption, webhook signature
│   ├── types/               # TypeScript type definitions and interfaces
│   └── middleware.ts        # Next.js session validation and cookie refresher
├── supabase/                # Supabase configuration and migrations
│   └── migrations/          # 59 SQL migration scripts
├── .env.local.example       # Example environment variables
├── next.config.ts           # Next.js configuration
├── package.json             # NPM package manifest
├── tsconfig.json            # TypeScript configuration
└── vitest.config.ts         # Vitest test configuration
```

## Key Locations

| Directory / File | Description |
|---|---|
| `src/app/(dashboard)/agents/page.tsx` | Entry page for AI agent configuration and playground |
| `src/lib/ai/` | Core AI engine: OpenAI, Anthropic, OpenAI-compatible, RAG, usage |
| `src/app/api/whatsapp/webhook/route.ts` | WhatsApp webhook ingestion and HMAC verification |
| `src/lib/flows/engine.ts` | Visual workflow graph execution engine |
| `src/components/flows/flow-canvas.tsx` | Drag-and-drop XYFlow canvas implementation |
| `src/lib/whatsapp/encryption.ts` | AES-256-GCM authenticated secret encryption |
| `supabase/migrations/` | Database schema migrations, RLS policies, and RPC definitions |
| `mcp-server/src/` | Model Context Protocol server exposing WACRM tools |

---
*Structure analysis: 2026-11-08*

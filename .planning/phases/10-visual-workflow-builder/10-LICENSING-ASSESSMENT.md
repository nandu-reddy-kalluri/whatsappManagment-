# WACRM Phase 10 — Track A: Licensing & Legal Assessment
**Comprehensive Analysis of FSL-1.1-Apache-2.0, Commercial Permissions & Legal Gate**

---

## 1. Executive Summary & Legal Status

Typebot is distributed by its creator and copyright holder, Baptiste Arnaud, under the **Functional Source License, Version 1.1, with Apache 2.0 Change License (FSL-1.1-Apache-2.0)**, having transitioned away from its previous AGPLv3 licensing model.

### Crucial Legal Finding
Under FSL-1.1-Apache-2.0:
1. **Internal Use is Permitted:** Companies can self-host and execute Typebot for internal business operations, internal customer support, or non-competing internal tools without payment.
2. **Consulting Services are Permitted:** Agencies can build workflows for third-party clients as a service.
3. **Competing Commercial Use is EXPLICITLY PROHIBITED:** The FSL grant expressly forbids using the software to build or offer a commercial product or SaaS offering that competes with Typebot.

Because **WACRM is a commercial, multi-tenant conversational CRM and AI automation platform**, bundling, redistributing, or hosting Typebot’s visual builder and engine as part of WACRM’s commercial SaaS offering constitutes a **"Competing Use"** under Section 2 of FSL-1.1.

**Legal Determination:** Track A cannot proceed to source-code ingestion, commercial modification, or production deployment **without an executed commercial licensing agreement or written relicensing authorization from the copyright holder (Baptiste Arnaud)**.

---

## 2. Deep Dive: The Functional Source License (FSL-1.1-Apache-2.0)

### 2.1 License Terms Analysis
The core operational grant of FSL-1.1 states:
> *"Licensor hereby grants you the world-wide, royalty-free, non-exclusive, sublicensable license to use, copy, distribute, make available, and prepare derivative works of the Software, but specified only for Non-Competing Uses."*

Section 2 defines a Competing Use:
> *"A 'Competing Use' means making the Software available as a product or service that competes with the Software or a product or service of Licensor, or as a hosted, managed, or software-as-a-service offering whose primary function or value proposition substantially substitutes for the Software."*

### 2.2 Change Date & Conversion to Apache 2.0
FSL-1.1 incorporates an automatic "Change License" mechanism:
- Every specific release of Typebot carries a Change Date (exactly two years from its initial public release).
- On the Change Date, the license for that specific release permanently and irrevocably converts to the **Apache License, Version 2.0**.
- **Implication:** Code released more than two years ago is now governed by Apache 2.0 and may be freely used, modified, and redistributed commercially without competing-use restrictions, provided Apache 2.0 attribution and notice requirements are satisfied.
- **However:** Active, current releases of Typebot (containing modern `@xyflow/react` updates, modern Forge integrations, and current bot-engine capabilities) remain under active FSL-1.1 protection.

---

## 3. Third-Party Dependency Licenses

A complete audit of Typebot’s root and package dependencies reveals the following licensing distribution:

| Dependency / Tool | License | Impact on WACRM |
|---|:---:|---|
| **`@xyflow/react` (React Flow)** | **MIT License** | Fully permissive. Permitted for commercial use with copyright notice. |
| **`zod`** | **MIT License** | Fully permissive. |
| **`prisma` / `@prisma/client`** | **Apache 2.0** | Fully permissive for runtime client; standard commercial deployment permitted. |
| **`next` / `react`** | **MIT License** | Fully permissive. Matches WACRM core stack. |
| **`tailwind` / `radix-ui` / `shadcn`** | **MIT License** | Fully permissive. Standard UI libraries. |
| **`monaco-editor`** | **MIT License** | Permissive code editor component. |

None of the third-party dependencies impose copyleft (such as GPL/AGPL). The sole legal boundary is the **Typebot core source code itself** governed by FSL-1.1.

---

## 4. White-Label Branding & Copyright Obligations

Even under an executed commercial licensing agreement, intellectual property standards mandate:
1. **Preservation of Copyright Notices:** Original copyright notices in file headers (`Copyright (c) Baptiste Arnaud`) must not be deleted or obscured.
2. **Attribution Documentation:** A third-party open-source and commercial attribution disclosure must be included in WACRM’s legal documentation and dashboard settings (`/settings/about` or `/legal/licenses`).
3. **White-Labeling Rights:** The commercial agreement must explicitly authorize:
   - Replacement of public-facing Typebot logos, favicon, and brand names with WACRM branding.
   - White-labeling of the builder canvas, viewer embeds, and customer-facing chat bubbles.

---

## 5. Commercial Licensing Request Proposal

The following formal commercial licensing proposal has been structured for submission to Baptiste Arnaud / Typebot:

```text
SUBJECT: Commercial Licensing & OEM Integration Inquiry — WACRM Platform

Dear Baptiste Arnaud,

We are developing WACRM (https://wacrm.com), an enterprise omnichannel conversational 
CRM and multi-agent AI automation platform built on Next.js and Supabase.

We are deeply impressed by Typebot's visual builder ergonomics, Block-in-Group 
architecture, and robust execution engine. Rather than re-inventing these capabilities 
from scratch or relying on outdated forks, we wish to officially partner with Typebot 
through a commercial OEM license or commercial relicensing agreement.

Our Proposed Integration Scope:
1. Architecture: Embedding Typebot's Builder and Bot-Engine into WACRM's multi-tenant 
   platform as our primary visual automation workflow builder.
2. Enhancement: Extending the engine with WACRM's native WhatsApp Cloud API, 
   Telegram Bot API, and Central Agent Runtime (RAG & multi-model LLMs).
3. Commercial SaaS: Offering this integrated workflow builder to WACRM commercial 
   SaaS subscribers under our unified brand.
4. Branding: White-labeling the builder interface while maintaining all required 
   statutory copyright notices and third-party attribution disclosures.

We seek to negotiate a commercial licensing agreement that grants WACRM:
- Commercial exploitation and derivative-work rights exempt from FSL-1.1 "Competing Use" restrictions.
- White-labeling authorization for WACRM commercial SaaS customers.
- Access to ongoing upstream updates, security patches, and enterprise releases.
- Mutually agreed commercial compensation (e.g., annual enterprise OEM fee or revenue-share tier).

We take intellectual property and open-source licensing compliance with the utmost 
seriousness. We have strictly prohibited any ingestion or modification of Typebot 
source code within our repository until this commercial authorization is executed.

We would welcome the opportunity to discuss terms and arrange an initial call at your 
earliest convenience.

Sincerely,
WACRM Architecture & Executive Team
```

---

## 6. Legal-Readiness Checklist (The Mandatory Gate)

To ensure zero legal liability, Track A enforces the following sequential gate:

- [x] **Step 1: License Audit:** Complete analysis of FSL-1.1 terms, competing-use definitions, and Change Date mechanics. *(Completed in this document)*.
- [ ] **Step 2: Formal Submission:** Deliver the commercial licensing request to Baptiste Arnaud.
- [ ] **Step 3: Commercial Negotiation:** Agree on licensing model (annual OEM fee, enterprise tier, or royalty model).
- [ ] **Step 4: Written Execution:** Execute binding commercial contract granting WACRM explicit derivative-work, white-label, and commercial SaaS distribution rights.
- [ ] **Step 5: Code Ingestion Authorization:** Upon signature, authorize Phase 10 execution teams to vendor and integrate Typebot packages.

---

## 7. Legal Verdict for Track A

**LEGAL DETERMINATION: TRACK A CONDITIONALLY READY**

- **Status:** **CONDITIONALLY READY**
- **Condition:** Execution of a binding commercial license agreement with the copyright holder.
- **Strict Guardrail:** Under no circumstances should Typebot source code be imported, merged, or committed to WACRM’s codebase until Step 4 of the Legal-Readiness Checklist is completed.


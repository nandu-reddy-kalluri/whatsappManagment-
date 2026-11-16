import { describe, it, expect } from "vitest";
import {
  interpolateVariables,
  extractVariableReferences,
  isValidVariableName,
} from "./variables";
import {
  validateFlowForActivation,
  longestAutoAdvancingChain,
  findAutoAdvancingCycles,
  reachableFromEntry,
} from "./validate";

// ============================================================
// Phase 10 Visual Workflow Builder — Comprehensive Test Suite
//
// Covers:
//   - New node types: group, ai_agent, http_fetch, wait
//   - Validation rules for each new type
//   - Outgoing edge derivation for graph traversal
//   - Auto-advancing chain / cycle detection with new types
//   - Variable interpolation edge cases
//   - Reachability from entry with new types
// ============================================================

// ---- Helpers ----

function makeNode(
  node_key: string,
  node_type: string,
  config: Record<string, unknown> = {}
) {
  return { node_key, node_type, config };
}

function makeFlow(entry: string | null = "start_1") {
  return {
    name: "Test Flow",
    trigger_type: "keyword" as const,
    trigger_config: { keywords: ["test"] },
    entry_node_id: entry,
  };
}

// ============================================================
// Group Node Validation
// ============================================================

describe("Group node validation", () => {
  it("passes with valid group config", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "grp_1" }),
      makeNode("grp_1", "group", {
        title: "Welcome Group",
        blocks: [
          { id: "b1", block_type: "message", text: "Hello" },
          { id: "b2", block_type: "message", text: "World" },
        ],
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const errors = issues.filter(
      (i) => i.severity === "error" && i.node_key === "grp_1"
    );
    expect(errors).toHaveLength(0);
  });

  it("reports error for empty title", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "grp_1" }),
      makeNode("grp_1", "group", {
        title: "",
        blocks: [{ id: "b1", block_type: "message", text: "Hello" }],
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const titleErr = issues.find(
      (i) => i.node_key === "grp_1" && i.field === "title"
    );
    expect(titleErr).toBeDefined();
    expect(titleErr?.severity).toBe("error");
  });

  it("reports error for empty blocks array", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "grp_1" }),
      makeNode("grp_1", "group", {
        title: "Group",
        blocks: [],
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const blocksErr = issues.find(
      (i) => i.node_key === "grp_1" && i.field === "blocks"
    );
    expect(blocksErr).toBeDefined();
  });

  it("reports error for duplicate block IDs", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "grp_1" }),
      makeNode("grp_1", "group", {
        title: "Group",
        blocks: [
          { id: "dup", block_type: "message", text: "A" },
          { id: "dup", block_type: "message", text: "B" },
        ],
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const dupErr = issues.find(
      (i) =>
        i.node_key === "grp_1" &&
        i.severity === "error" &&
        i.message.toLowerCase().includes("duplicate")
    );
    expect(dupErr).toBeDefined();
  });

  it("reports error for unresolved next_node_key", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "grp_1" }),
      makeNode("grp_1", "group", {
        title: "Group",
        blocks: [{ id: "b1", block_type: "message", text: "Hi" }],
        next_node_key: "nonexistent_node",
      }),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const nextErr = issues.find(
      (i) =>
        i.node_key === "grp_1" &&
        i.field === "next_node_key" &&
        i.severity === "error"
    );
    expect(nextErr).toBeDefined();
  });
});

// ============================================================
// AI Agent Node Validation
// ============================================================

describe("AI Agent node validation", () => {
  it("passes with valid ai_agent config", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "ai_1" }),
      makeNode("ai_1", "ai_agent", {
        output_var: "ai_response",
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const errors = issues.filter(
      (i) => i.severity === "error" && i.node_key === "ai_1"
    );
    expect(errors).toHaveLength(0);
  });

  it("reports error for missing output_var", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "ai_1" }),
      makeNode("ai_1", "ai_agent", {
        output_var: "",
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const varErr = issues.find(
      (i) => i.node_key === "ai_1" && i.field === "output_var"
    );
    expect(varErr).toBeDefined();
    expect(varErr?.severity).toBe("error");
  });

  it("reports error for invalid output_var syntax", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "ai_1" }),
      makeNode("ai_1", "ai_agent", {
        output_var: "123-bad",
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const varErr = issues.find(
      (i) => i.node_key === "ai_1" && i.field === "output_var"
    );
    expect(varErr).toBeDefined();
  });

  it("reports error for missing next_node_key", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "ai_1" }),
      makeNode("ai_1", "ai_agent", {
        output_var: "result",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const nextErr = issues.find(
      (i) => i.node_key === "ai_1" && i.field === "next_node_key"
    );
    expect(nextErr).toBeDefined();
  });
});

// ============================================================
// HTTP Fetch Node Validation
// ============================================================

describe("HTTP Fetch node validation", () => {
  it("passes with valid http_fetch config", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "http_1" }),
      makeNode("http_1", "http_fetch", {
        url: "https://api.example.com/data",
        method: "GET",
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const errors = issues.filter(
      (i) => i.severity === "error" && i.node_key === "http_1"
    );
    expect(errors).toHaveLength(0);
  });

  it("reports error for empty URL", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "http_1" }),
      makeNode("http_1", "http_fetch", {
        url: "",
        method: "GET",
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const urlErr = issues.find(
      (i) => i.node_key === "http_1" && i.field === "url"
    );
    expect(urlErr).toBeDefined();
  });

  it("reports error for invalid HTTP method", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "http_1" }),
      makeNode("http_1", "http_fetch", {
        url: "https://api.example.com",
        method: "INVALID",
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const methodErr = issues.find(
      (i) => i.node_key === "http_1" && i.field === "method"
    );
    expect(methodErr).toBeDefined();
  });

  it("reports error for unresolved next_node_key", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "http_1" }),
      makeNode("http_1", "http_fetch", {
        url: "https://example.com",
        method: "POST",
        next_node_key: "nonexistent",
      }),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const nextErr = issues.find(
      (i) => i.node_key === "http_1" && i.field === "next_node_key"
    );
    expect(nextErr).toBeDefined();
  });
});

// ============================================================
// Wait Node Validation
// ============================================================

describe("Wait node validation", () => {
  it("passes with valid wait config", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "wait_1" }),
      makeNode("wait_1", "wait", {
        delay_seconds: 300,
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const errors = issues.filter(
      (i) => i.severity === "error" && i.node_key === "wait_1"
    );
    expect(errors).toHaveLength(0);
  });

  it("reports error for zero delay", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "wait_1" }),
      makeNode("wait_1", "wait", {
        delay_seconds: 0,
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const delayErr = issues.find(
      (i) => i.node_key === "wait_1" && i.field === "delay_seconds"
    );
    expect(delayErr).toBeDefined();
  });

  it("reports error for negative delay", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "wait_1" }),
      makeNode("wait_1", "wait", {
        delay_seconds: -10,
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const delayErr = issues.find(
      (i) => i.node_key === "wait_1" && i.field === "delay_seconds"
    );
    expect(delayErr).toBeDefined();
  });

  it("reports error for delay exceeding 7 days", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "wait_1" }),
      makeNode("wait_1", "wait", {
        delay_seconds: 604801, // 7 days + 1 second
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const delayErr = issues.find(
      (i) => i.node_key === "wait_1" && i.field === "delay_seconds"
    );
    expect(delayErr).toBeDefined();
  });

  it("reports error for missing next_node_key", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "wait_1" }),
      makeNode("wait_1", "wait", {
        delay_seconds: 60,
      }),
      makeNode("end_1", "end", {}),
    ];
    const issues = validateFlowForActivation(makeFlow(), nodes);
    const nextErr = issues.find(
      (i) => i.node_key === "wait_1" && i.field === "next_node_key"
    );
    expect(nextErr).toBeDefined();
  });
});

// ============================================================
// Auto-advancing chain detection with new types
// ============================================================

describe("Auto-advancing chains with new node types", () => {
  it("detects chain through group → ai_agent → http_fetch → wait", () => {
    const nodes = [
      makeNode("grp_1", "group", {
        title: "G",
        blocks: [{ id: "b1", block_type: "message", text: "Hi" }],
        next_node_key: "ai_1",
      }),
      makeNode("ai_1", "ai_agent", {
        output_var: "r",
        next_node_key: "http_1",
      }),
      makeNode("http_1", "http_fetch", {
        url: "https://example.com",
        method: "GET",
        next_node_key: "wait_1",
      }),
      makeNode("wait_1", "wait", {
        delay_seconds: 60,
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];
    const chain = longestAutoAdvancingChain(nodes);
    // All 4 new types are auto-advancing, so the chain is grp->ai->http->wait = 4 nodes
    expect(chain).not.toBeNull();
    expect(chain!.length).toBe(4);
  });

  it("detects auto-advancing cycle through new types", () => {
    const nodes = [
      makeNode("ai_1", "ai_agent", {
        output_var: "r",
        next_node_key: "wait_1",
      }),
      makeNode("wait_1", "wait", {
        delay_seconds: 10,
        next_node_key: "ai_1", // cycle back
      }),
    ];
    const cycles = findAutoAdvancingCycles(nodes);
    expect(cycles.length).toBeGreaterThan(0);
    const cycleKeys = cycles[0];
    expect(cycleKeys).toContain("ai_1");
    expect(cycleKeys).toContain("wait_1");
  });
});

// ============================================================
// Reachability with new node types
// ============================================================

describe("Reachability with new node types", () => {
  it("reaches nodes connected through group → ai_agent → end", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "grp_1" }),
      makeNode("grp_1", "group", {
        title: "G",
        blocks: [{ id: "b1", block_type: "message", text: "Hi" }],
        next_node_key: "ai_1",
      }),
      makeNode("ai_1", "ai_agent", {
        output_var: "r",
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
      makeNode("orphan_1", "send_message", {
        text: "lonely",
        next_node_key: "end_1",
      }),
    ];
    const reached = reachableFromEntry("start_1", nodes);
    expect(reached.has("start_1")).toBe(true);
    expect(reached.has("grp_1")).toBe(true);
    expect(reached.has("ai_1")).toBe(true);
    expect(reached.has("end_1")).toBe(true);
    expect(reached.has("orphan_1")).toBe(false);
  });
});

// ============================================================
// Mixed flow validation — complex Phase 10 flow graph
// ============================================================

describe("Complex Phase 10 flow graph validation", () => {
  it("validates a full flow with all new node types", () => {
    const nodes = [
      makeNode("start_1", "start", { next_node_key: "grp_1" }),
      makeNode("grp_1", "group", {
        title: "Welcome Group",
        blocks: [
          { id: "b1", block_type: "message", text: "Welcome!" },
          { id: "b2", block_type: "input", prompt_text: "Name?", var_key: "name" },
        ],
        next_node_key: "ai_1",
      }),
      makeNode("ai_1", "ai_agent", {
        output_var: "ai_reply",
        next_node_key: "http_1",
      }),
      makeNode("http_1", "http_fetch", {
        url: "https://api.example.com/enrich",
        method: "POST",
        body: '{"name": "{{vars.name}}"}',
        output_var: "enriched",
        next_node_key: "wait_1",
      }),
      makeNode("wait_1", "wait", {
        delay_seconds: 3600,
        next_node_key: "msg_1",
      }),
      makeNode("msg_1", "send_message", {
        text: "Follow-up: {{vars.ai_reply}}",
        next_node_key: "end_1",
      }),
      makeNode("end_1", "end", {}),
    ];

    const issues = validateFlowForActivation(makeFlow(), nodes);
    const errors = issues.filter((i) => i.severity === "error");
    expect(errors).toHaveLength(0);
  });
});

// ============================================================
// Variable interpolation — additional Phase 10 edge cases
// ============================================================

describe("Variable interpolation edge cases", () => {
  it("handles nested object values via JSON serialization", () => {
    const result = interpolateVariables("Data: {{vars.payload}}", {
      vars: { payload: { key: "value", nested: true } },
    });
    expect(result).toBe('Data: {"key":"value","nested":true}');
  });

  it("handles numeric values", () => {
    const result = interpolateVariables("Score: {{vars.score}}", {
      vars: { score: 42 },
    });
    expect(result).toBe("Score: 42");
  });

  it("handles boolean values", () => {
    const result = interpolateVariables("Active: {{vars.active}}", {
      vars: { active: false },
    });
    expect(result).toBe("Active: false");
  });

  it("handles whitespace around variable keys", () => {
    const result = interpolateVariables("Hi {{ contact.name }}!", {
      contact: { name: "Bob" },
    });
    expect(result).toBe("Hi Bob!");
  });

  it("handles empty template string", () => {
    const result = interpolateVariables("", { vars: { x: "y" } });
    expect(result).toBe("");
  });

  it("handles null/undefined template", () => {
    // @ts-expect-error — testing runtime guard
    expect(interpolateVariables(null, {})).toBe("");
    // @ts-expect-error — testing runtime guard
    expect(interpolateVariables(undefined, {})).toBe("");
  });

  it("extracts variables from complex templates", () => {
    const refs = extractVariableReferences(
      "{{contact.name}} ordered {{flow.item}} at {{sys.now}}"
    );
    expect(refs).toContain("contact.name");
    expect(refs).toContain("flow.item");
    expect(refs).toContain("sys.now");
    expect(refs).toHaveLength(3);
  });

  it("validates various variable name patterns", () => {
    expect(isValidVariableName("_private")).toBe(true);
    expect(isValidVariableName("camelCase")).toBe(true);
    expect(isValidVariableName("UPPER_CASE_123")).toBe(true);
    expect(isValidVariableName("")).toBe(false);
    expect(isValidVariableName("with.dot")).toBe(false);
    expect(isValidVariableName("with space")).toBe(false);
  });
});


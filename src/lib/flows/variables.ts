/**
 * Flow Variable Scoping & Dynamic Interpolation (Phase 10 — FLOW-02)
 *
 * Provides safe regex-based variable substitution and extraction for
 * flow messages, conditions, and HTTP payloads. Zero eval() or Function().
 */

export interface InterpolationContext {
  vars?: Record<string, unknown>;
  contact?: {
    id?: string;
    name?: string | null;
    phone_number?: string | null;
    email?: string | null;
    company?: string | null;
    custom_fields?: Record<string, unknown>;
    [key: string]: unknown;
  };
  sys?: {
    channel?: string;
    now?: string;
    conversation_id?: string;
    [key: string]: unknown;
  };
}

const VARIABLE_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

/**
 * Replace {{var}} references in a template string with evaluated context values.
 */
export function interpolateVariables(
  template: string,
  context: InterpolationContext = {}
): string {
  if (!template || typeof template !== "string") return "";

  const { vars = {}, contact = {}, sys = {} } = context;

  return template.replace(VARIABLE_REGEX, (match, key: string) => {
    const trimmed = key.trim();

    // 1. Contact variables: {{contact.name}}, {{contact.phone_number}}, etc.
    if (trimmed.startsWith("contact.")) {
      const field = trimmed.slice(8);
      if (field.startsWith("custom_fields.")) {
        const customKey = field.slice(14);
        const val = contact.custom_fields?.[customKey];
        return val !== undefined && val !== null ? String(val) : "";
      }
      const val = contact[field];
      return val !== undefined && val !== null ? String(val) : "";
    }

    // 2. System variables: {{sys.channel}}, {{sys.now}}, etc.
    if (trimmed.startsWith("sys.")) {
      const field = trimmed.slice(4);
      if (field === "now") {
        return new Date().toISOString();
      }
      const val = sys[field];
      return val !== undefined && val !== null ? String(val) : "";
    }

    // 3. Flow / run variables: {{flow.var}}, {{vars.var}}, or bare {{var}}
    let varKey = trimmed;
    if (varKey.startsWith("flow.")) {
      varKey = varKey.slice(5);
    } else if (varKey.startsWith("vars.")) {
      varKey = varKey.slice(5);
    } else if (varKey.startsWith("ai.")) {
      varKey = varKey.slice(3);
    }

    const val = vars[varKey];
    if (val !== undefined && val !== null) {
      if (typeof val === "object") {
        return JSON.stringify(val);
      }
      return String(val);
    }

    // If not found in vars, check top-level contact field fallback
    if (contact[varKey] !== undefined && contact[varKey] !== null) {
      return String(contact[varKey]);
    }

    return "";
  });
}

/**
 * Extracts all unique variable keys referenced inside a template.
 */
export function extractVariableReferences(template: string): string[] {
  if (!template || typeof template !== "string") return [];

  const matches = new Set<string>();
  let match: RegExpExecArray | null;
  const regex = new RegExp(VARIABLE_REGEX);

  while ((match = regex.exec(template)) !== null) {
    if (match[1]) {
      matches.add(match[1].trim());
    }
  }

  return Array.from(matches);
}

/**
 * Validates whether a variable identifier is syntactically sound.
 */
export function isValidVariableName(name: string): boolean {
  if (!name || typeof name !== "string") return false;
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name.trim());
}


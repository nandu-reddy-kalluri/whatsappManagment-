import { executeSafeHttpFetch, type SafeHttpFetchConfig } from '@/lib/flows/safe-fetch';
import { interpolateTypebotVariables } from './markdown';
import type { VariableV6 } from './types';

export interface WebhookVariableMapping {
  id?: string;
  bodyPath?: string;
  variableId: string;
}

export interface WebhookHeaderItem {
  id?: string;
  key: string;
  value: string;
}

export interface WebhookQueryParamItem {
  id?: string;
  key: string;
  value: string;
}

export interface WebhookBlockOptions {
  url?: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: WebhookHeaderItem[] | Record<string, string>;
  queryParams?: WebhookQueryParamItem[] | Record<string, string>;
  body?: string;
  responseVariableMapping?: WebhookVariableMapping[];
  timeoutSeconds?: number;
}

export interface WebhookBlock {
  id: string;
  type: string; // 'webhook' | 'http_fetch' | 'Webhook'
  options?: WebhookBlockOptions;
  outgoingEdgeId?: string;
}

export interface WebhookExecutionResult {
  success: boolean;
  statusCode?: number;
  statusText?: string;
  responseBody?: string;
  parsedJson?: unknown;
  mutatedVariables: Record<string, unknown>;
  error?: string;
}

/**
 * Extracts a value from a nested JSON structure using dot/bracket path notation.
 * Examples:
 *   "data.token" -> obj.data.token
 *   "users[0].name" or "users.0.name" -> obj.users[0].name
 *   "result.price" -> obj.result.price
 */
export function extractJsonPath(data: unknown, path?: string): unknown {
  if (data === null || data === undefined) return undefined;
  if (!path || path === '.' || path === 'body' || path.trim() === '') {
    return data;
  }

  // Normalize bracket notation: users[0].id -> users.0.id
  const cleanPath = path.replace(/\[(\w+)\]/g, '.$1').replace(/^\./, '');
  const keys = cleanPath.split('.');

  let current: unknown = data;
  for (const key of keys) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

const DANGEROUS_HEADERS = new Set([
  'host',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-real-ip',
  'transfer-encoding',
  'connection',
]);

/**
 * Executes a Typebot Webhook / HTTP Fetch block with strict multi-layer SSRF defenses.
 */
export async function executeWebhookBlock(
  block: WebhookBlock,
  sessionVariables: Record<string, unknown>,
  variablesList?: VariableV6[],
): Promise<WebhookExecutionResult> {
  const options = block.options || {};
  const mutatedVariables: Record<string, unknown> = {};

  if (!options.url) {
    return {
      success: false,
      mutatedVariables,
      error: 'Webhook block options missing target URL',
    };
  }

  // 1. Interpolate URL with session variables
  let rawUrl = interpolateTypebotVariables(options.url, sessionVariables).trim();

  // Append query params if present
  if (options.queryParams) {
    try {
      const urlObj = new URL(rawUrl);
      if (Array.isArray(options.queryParams)) {
        for (const item of options.queryParams) {
          if (item.key) {
            const val = interpolateTypebotVariables(item.value, sessionVariables);
            urlObj.searchParams.append(item.key, val);
          }
        }
      } else if (typeof options.queryParams === 'object') {
        for (const [key, val] of Object.entries(options.queryParams)) {
          if (key) {
            const interpolated = interpolateTypebotVariables(String(val), sessionVariables);
            urlObj.searchParams.append(key, interpolated);
          }
        }
      }
      rawUrl = urlObj.toString();
    } catch {
      // Invalid URL will be caught by safe fetch pre-flight
    }
  }

  // 2. Prepare headers (filter dangerous headers)
  const headers: Record<string, string> = {};
  if (Array.isArray(options.headers)) {
    for (const h of options.headers) {
      if (h.key && !DANGEROUS_HEADERS.has(h.key.toLowerCase())) {
        headers[h.key] = interpolateTypebotVariables(h.value, sessionVariables);
      }
    }
  } else if (options.headers && typeof options.headers === 'object') {
    for (const [k, v] of Object.entries(options.headers)) {
      if (k && !DANGEROUS_HEADERS.has(k.toLowerCase())) {
        headers[k] = interpolateTypebotVariables(String(v), sessionVariables);
      }
    }
  }

  // 3. Prepare body
  const body = options.body
    ? interpolateTypebotVariables(options.body, sessionVariables)
    : undefined;

  const fetchConfig: SafeHttpFetchConfig = {
    url: rawUrl,
    method: options.method || 'GET',
    headers,
    body,
  };

  try {
    const fetchResult = await executeSafeHttpFetch(fetchConfig, sessionVariables);

    // 4. Map response variables
    if (Array.isArray(options.responseVariableMapping)) {
      for (const mapping of options.responseVariableMapping) {
        if (!mapping.variableId) continue;

        const varDef = variablesList?.find((v) => v.id === mapping.variableId);
        const varName = varDef ? varDef.name : mapping.variableId;

        let extractedValue: unknown;
        const bodyPathLower = (mapping.bodyPath || '').trim().toLowerCase();

        if (bodyPathLower === 'status' || bodyPathLower === 'statuscode') {
          extractedValue = fetchResult.status;
        } else if (bodyPathLower === 'statustext') {
          extractedValue = fetchResult.statusText;
        } else {
          const sourceData = fetchResult.parsedJson !== undefined ? fetchResult.parsedJson : fetchResult.bodyText;
          extractedValue = extractJsonPath(sourceData, mapping.bodyPath);
        }

        const normalizedValue = extractedValue !== undefined ? extractedValue : null;
        mutatedVariables[varName] = normalizedValue;
        mutatedVariables[mapping.variableId] = normalizedValue;
      }
    }

    return {
      success: fetchResult.status >= 200 && fetchResult.status < 400,
      statusCode: fetchResult.status,
      statusText: fetchResult.statusText,
      responseBody: fetchResult.bodyText,
      parsedJson: fetchResult.parsedJson,
      mutatedVariables,
    };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      mutatedVariables,
      error: errorMsg,
    };
  }
}

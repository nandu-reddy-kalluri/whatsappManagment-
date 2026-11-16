import vm from 'node:vm';

export interface ScriptExecutionResult {
  success: boolean;
  mutatedVariables: Record<string, unknown>;
  returnValue?: unknown;
  executionTimeMs: number;
  error?: string;
}

const MAX_SCRIPT_LENGTH = 65536; // 64KB
const SCRIPT_TIMEOUT_MS = 500; // 500ms hard ceiling

/**
 * Executes a Typebot custom JavaScript block in a strictly isolated, null-prototype VM context.
 */
export function executeScriptBlock(
  code: string,
  variables: Record<string, unknown>,
): ScriptExecutionResult {
  if (!code || typeof code !== 'string') {
    return { success: true, mutatedVariables: {}, executionTimeMs: 0 };
  }

  if (code.length > MAX_SCRIPT_LENGTH) {
    return {
      success: false,
      mutatedVariables: {},
      executionTimeMs: 0,
      error: `Script length exceeds maximum allowed limit (${MAX_SCRIPT_LENGTH} chars)`,
    };
  }

  const startTime = Date.now();

  // Construct secure, null-prototype sandbox
  const sandbox: Record<string, unknown> = Object.create(null);

  // Neutralize dangerous host resources
  sandbox.process = undefined;
  sandbox.require = undefined;
  sandbox.fetch = undefined;
  sandbox.Buffer = undefined;
  sandbox.global = undefined;

  try {
    const context = vm.createContext(sandbox);

    // Initialize variables inside the isolated V8 realm using in-realm JSON.parse.
    // This guarantees that all objects, arrays, and built-in prototypes belong
    // strictly to the isolated realm and have ZERO references or prototype links
    // to the host Node.js environment.
    const safeVarsJson = JSON.stringify(variables ?? {});
    vm.runInContext(
      `(function() {
        var v = JSON.parse(${JSON.stringify(safeVarsJson)});
        this.variables = v;
        for (var k in v) {
          if (Object.prototype.hasOwnProperty.call(v, k)) {
            this[k] = v[k];
          }
        }
      }).call(this);`,
      context,
      { filename: 'typebot-init.vm' },
    );

    // If code has no return statement and is a single expression, support returning it
    let scriptBody = code.trim();
    const isStatement = /^(while|for|if|let|const|var|function|do|switch|try)\b/.test(scriptBody);
    if (!isStatement && !scriptBody.includes('return') && !scriptBody.includes(';') && !scriptBody.includes('\n')) {
      scriptBody = `return (${scriptBody});`;
    }

    const wrappedCode = `
      (function() {
        ${scriptBody}
      })();
    `;

    const script = new vm.Script(wrappedCode, {
      filename: 'typebot-script.vm',
    });

    const rawReturn = script.runInContext(context, {
      timeout: SCRIPT_TIMEOUT_MS,
      displayErrors: true,
      breakOnSigint: true,
    });

    const executionTimeMs = Date.now() - startTime;

    // Extract mutated variables strictly via in-realm JSON.stringify
    const rawVarsJson = vm.runInContext(
      `(function() {
        var out = {};
        if (typeof this.variables === 'object' && this.variables !== null) {
          for (var vk in this.variables) {
            if (Object.prototype.hasOwnProperty.call(this.variables, vk)) {
              out[vk] = this.variables[vk];
            }
          }
        }
        var keys = Object.keys(this);
        for (var i = 0; i < keys.length; i++) {
          var gk = keys[i];
          if (
            gk !== 'variables' &&
            gk !== 'process' &&
            gk !== 'require' &&
            gk !== 'fetch' &&
            gk !== 'Buffer' &&
            gk !== 'global' &&
            gk !== 'globalThis' &&
            !gk.startsWith('__')
          ) {
            out[gk] = this[gk];
          }
        }
        return JSON.stringify(out);
      }).call(this);`,
      context,
      { timeout: 200, filename: 'typebot-extract.vm' },
    );

    const mutatedVariables: Record<string, unknown> =
      typeof rawVarsJson === 'string' ? JSON.parse(rawVarsJson) : {};

    let clonedReturn: unknown;
    if (rawReturn !== undefined) {
      try {
        clonedReturn = JSON.parse(JSON.stringify(rawReturn));
      } catch {
        clonedReturn = String(rawReturn);
      }
    }

    return {
      success: true,
      mutatedVariables,
      returnValue: clonedReturn,
      executionTimeMs,
    };
  } catch (err: unknown) {
    const executionTimeMs = Date.now() - startTime;
    const errorMessage = err instanceof Error ? err.message : String(err);

    return {
      success: false,
      mutatedVariables: {},
      executionTimeMs,
      error: errorMessage.includes('timed out') || errorMessage.includes('execution timed out')
        ? `Script execution timed out after ${SCRIPT_TIMEOUT_MS}ms`
        : `Script execution error: ${errorMessage}`,
    };
  }
}

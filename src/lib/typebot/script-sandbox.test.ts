import { describe, it, expect } from 'vitest';
import { executeScriptBlock } from './script-sandbox';

describe('Typebot Script Sandbox & Security Isolation', () => {
  it('executes safe arithmetic and string manipulations with variables', () => {
    const code = `
      variables.total = (variables.price * variables.quantity) * 1.1;
      return "Calculated total: " + variables.total.toFixed(2);
    `;

    const variables = { price: 20, quantity: 3 };
    const result = executeScriptBlock(code, variables);

    expect(result.success).toBe(true);
    expect(result.mutatedVariables.total).toBeCloseTo(66);
    expect(result.returnValue).toBe('Calculated total: 66.00');
  });

  it('allows single-expression return without explicit function syntax', () => {
    const code = 'variables.name.toUpperCase() + "!"';
    const result = executeScriptBlock(code, { name: 'alice' });

    expect(result.success).toBe(true);
    expect(result.returnValue).toBe('ALICE!');
  });

  it('captures new variables created during script execution', () => {
    const code = `
      variables.discount_code = 'SAVE20';
      variables.is_eligible = true;
    `;

    const result = executeScriptBlock(code, {});
    expect(result.success).toBe(true);
    expect(result.mutatedVariables.discount_code).toBe('SAVE20');
    expect(result.mutatedVariables.is_eligible).toBe(true);
  });

  it('enforces 500ms timeout on infinite loops and CPU starvation', () => {
    const infiniteLoopCode = 'while (true) {}';
    const result = executeScriptBlock(infiniteLoopCode, {});

    expect(result.success).toBe(false);
    expect(result.error).toContain('timed out');
  });

  it('blocks host escape attempts via process, require, or global', () => {
    const maliciousCode1 = 'return typeof process;';
    const res1 = executeScriptBlock(maliciousCode1, {});
    expect(res1.returnValue).toBe('undefined');

    const maliciousCode2 = 'return typeof require;';
    const res2 = executeScriptBlock(maliciousCode2, {});
    expect(res2.returnValue).toBe('undefined');

    const maliciousCode3 = 'return typeof fetch;';
    const res3 = executeScriptBlock(maliciousCode3, {});
    expect(res3.returnValue).toBe('undefined');

    const maliciousCode4 = 'try { return Math.constructor.constructor("return typeof process")(); } catch(e) { return "caught"; }';
    const res4 = executeScriptBlock(maliciousCode4, {});
    expect(res4.returnValue).toBe('undefined');

    const maliciousCode5 = 'try { return variables.constructor.constructor("return typeof process")(); } catch(e) { return "caught"; }';
    const res5 = executeScriptBlock(maliciousCode5, { a: 1 });
    expect(res5.returnValue).toBe('undefined');
  });

  it('rejects scripts exceeding maximum length (64KB)', () => {
    const oversizedCode = 'a'.repeat(70000);
    const result = executeScriptBlock(oversizedCode, {});

    expect(result.success).toBe(false);
    expect(result.error).toContain('Script length exceeds maximum');
  });
});

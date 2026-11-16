import { describe, it, expect, vi, beforeEach } from 'vitest';
import { executeWebhookBlock, extractJsonPath } from './webhook-executor';
import * as safeFetchModule from '@/lib/flows/safe-fetch';

describe('Typebot Webhook Executor & SSRF Protection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('extractJsonPath', () => {
    const sample = {
      user: {
        id: 42,
        name: 'Alice',
        roles: ['admin', 'editor'],
        profile: {
          bio: 'Engineer',
        },
      },
      status: 'active',
    };

    it('extracts nested dot-path properties', () => {
      expect(extractJsonPath(sample, 'user.name')).toBe('Alice');
      expect(extractJsonPath(sample, 'user.profile.bio')).toBe('Engineer');
      expect(extractJsonPath(sample, 'status')).toBe('active');
    });

    it('extracts array elements via index and bracket notation', () => {
      expect(extractJsonPath(sample, 'user.roles[0]')).toBe('admin');
      expect(extractJsonPath(sample, 'user.roles.1')).toBe('editor');
    });

    it('returns root data when path is empty or dot', () => {
      expect(extractJsonPath(sample, '')).toEqual(sample);
      expect(extractJsonPath(sample, '.')).toEqual(sample);
    });

    it('returns undefined safely when key not found', () => {
      expect(extractJsonPath(sample, 'user.nonexistent.field')).toBeUndefined();
    });
  });

  describe('executeWebhookBlock', () => {
    it('interpolates URL and executes safe fetch, mapping response variables', async () => {
      vi.spyOn(safeFetchModule, 'executeSafeHttpFetch').mockResolvedValue({
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'application/json' },
        bodyText: JSON.stringify({ token: 'abc-123', profile: { tier: 'pro' } }),
        parsedJson: { token: 'abc-123', profile: { tier: 'pro' } },
      });

      const block = {
        id: 'block-wh-1',
        type: 'webhook',
        options: {
          url: 'https://api.example.com/v1/auth?user={{username}}',
          method: 'POST' as const,
          headers: [{ key: 'X-App', value: 'WACRM' }],
          responseVariableMapping: [
            { variableId: 'var-token', bodyPath: 'token' },
            { variableId: 'var-tier', bodyPath: 'profile.tier' },
            { variableId: 'var-status', bodyPath: 'status' },
          ],
        },
      };

      const variablesList = [
        { id: 'var-token', name: 'auth_token' },
        { id: 'var-tier', name: 'user_tier' },
        { id: 'var-status', name: 'http_status' },
      ];

      const sessionVars = { username: 'testuser' };

      const result = await executeWebhookBlock(block, sessionVars, variablesList);

      expect(result.success).toBe(true);
      expect(result.statusCode).toBe(200);
      expect(result.mutatedVariables.auth_token).toBe('abc-123');
      expect(result.mutatedVariables.user_tier).toBe('pro');
      expect(result.mutatedVariables.http_status).toBe(200);
    });

    it('blocks SSRF attempts to private IP / AWS metadata via safeFetch denial', async () => {
      vi.spyOn(safeFetchModule, 'executeSafeHttpFetch').mockRejectedValue(
        new Error('SSRF blocked request to non-public destination: http://169.254.169.254/latest/meta-data'),
      );

      const block = {
        id: 'block-wh-ssrf',
        type: 'webhook',
        options: {
          url: 'http://169.254.169.254/latest/meta-data',
          method: 'GET' as const,
        },
      };

      const result = await executeWebhookBlock(block, {});
      expect(result.success).toBe(false);
      expect(result.error).toContain('SSRF blocked');
    });

    it('strips dangerous headers like Host and X-Forwarded-For', async () => {
      const fetchSpy = vi.spyOn(safeFetchModule, 'executeSafeHttpFetch').mockResolvedValue({
        status: 200,
        statusText: 'OK',
        headers: {},
        bodyText: '{}',
        parsedJson: {},
      });

      const block = {
        id: 'block-wh-headers',
        type: 'webhook',
        options: {
          url: 'https://api.example.com/check',
          headers: [
            { key: 'Host', value: 'evil.internal' },
            { key: 'X-Forwarded-For', value: '127.0.0.1' },
            { key: 'Authorization', value: 'Bearer token123' },
          ],
        },
      };

      await executeWebhookBlock(block, {});
      expect(fetchSpy).toHaveBeenCalled();
      const calledConfig = fetchSpy.mock.calls[0][0];
      expect(calledConfig.headers).not.toHaveProperty('Host');
      expect(calledConfig.headers).not.toHaveProperty('X-Forwarded-For');
      expect(calledConfig.headers).toHaveProperty('Authorization', 'Bearer token123');
    });
  });
});

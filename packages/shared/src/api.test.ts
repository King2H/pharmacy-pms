import { describe, expect, it } from 'vitest';
import { API_BASE_PATH, apiPath } from './api.js';

describe('apiPath', () => {
  it('puts a path under the versioned base', () => {
    expect(apiPath('/health')).toBe('/api/v1/health');
    expect(apiPath('/health').startsWith(API_BASE_PATH)).toBe(true);
  });

  it('refuses a path without a leading slash', () => {
    expect(() => apiPath('health')).toThrow('must start with "/"');
  });
});

import { describe, expect, it } from 'vitest';
import { usesExamplePassword } from './examplePasswords.js';

describe('usesExamplePassword', () => {
  it('finds both example passwords of deploy/.env.example', () => {
    expect(usesExamplePassword('postgres://pms:change-me-owner@postgres:5432/pms')).toBe(true);
    expect(usesExamplePassword('postgres://pms_api:change-me-api@postgres:5432/pms')).toBe(true);
    expect(usesExamplePassword('postgresql://pms_api:change%2Dme%2Dapi@postgres:5432/pms')).toBe(true);
  });

  it('accepts other passwords, the development ones included', () => {
    for (const url of [
      'postgres://pms:pms@localhost:5433/pms',
      'postgres://pms_api:pms_api@localhost:5433/pms',
      'postgres://pms_api:3f9c0a7e1b2d4c6e8f0a1b2c3d4e5f60@postgres:5432/pms',
      'postgres://pms_api:change-me@postgres:5432/pms',
      'postgres://pms_api@postgres:5432/pms',
      'not an address',
    ]) {
      expect(usesExamplePassword(url)).toBe(false);
    }
  });
});

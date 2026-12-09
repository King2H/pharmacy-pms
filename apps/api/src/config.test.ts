import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

const DATABASE_URL = 'postgres://pms_api:secret@localhost:5433/pms';

describe('loadConfig', () => {
  it('applies defaults', () => {
    expect(loadConfig({ DATABASE_URL })).toEqual({
      DATABASE_URL,
      PORT: 3000,
      LOG_LEVEL: 'info',
      LOG_KEEP_DAYS: 30,
      SESSION_IDLE_TIMEOUT_MINUTES: 480,
      SESSION_ABSOLUTE_TIMEOUT_HOURS: 12,
      SESSION_COOKIE_SECURE: true,
      TRUST_PROXY: 0,
    });
  });

  it('reads and converts settings', () => {
    const config = loadConfig({
      DATABASE_URL,
      PORT: '8080',
      LOG_LEVEL: 'debug',
      LOG_DIR: '/var/log/pms',
      LOG_KEEP_DAYS: '90',
      SESSION_IDLE_TIMEOUT_MINUTES: '60',
      SESSION_ABSOLUTE_TIMEOUT_HOURS: '10',
      SESSION_COOKIE_SECURE: 'false',
      WEB_DIR: '/app/web',
      TRUST_PROXY: '1',
    });
    expect(config).toMatchObject({
      PORT: 8080,
      LOG_LEVEL: 'debug',
      LOG_DIR: '/var/log/pms',
      LOG_KEEP_DAYS: 90,
      SESSION_IDLE_TIMEOUT_MINUTES: 60,
      SESSION_ABSOLUTE_TIMEOUT_HOURS: 10,
      SESSION_COOKIE_SECURE: false,
      WEB_DIR: '/app/web',
      TRUST_PROXY: 1,
    });
  });

  it('treats empty values as not set', () => {
    const config = loadConfig({ DATABASE_URL, PORT: '', LOG_DIR: '' });
    expect(config.PORT).toBe(3000);
    expect(config.LOG_DIR).toBeUndefined();
  });

  it('lists every problem at once', () => {
    let message = '';
    try {
      loadConfig({ PORT: '99999', LOG_LEVEL: 'loud', SESSION_COOKIE_SECURE: 'yes', TRUST_PROXY: 'all' });
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      message = (error as Error).message;
    }
    expect(message).toContain('DATABASE_URL: is required');
    expect(message).toContain('PORT:');
    expect(message).toContain('LOG_LEVEL:');
    expect(message).toContain('SESSION_COOKIE_SECURE: must be true or false');
    expect(message).toContain('TRUST_PROXY:');
  });

  it('refuses a database address that is not PostgreSQL', () => {
    expect(() => loadConfig({ DATABASE_URL: 'mysql://x@y/z' })).toThrow('must be a postgres:// connection address');
  });
});

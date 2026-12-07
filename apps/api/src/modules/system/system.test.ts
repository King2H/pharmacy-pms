import { businessDate, ClockResponseSchema, toEthiopian } from '@pms/shared';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createDatabase } from '../../db/database.js';
import { resolveTestDatabaseUrls } from '../../tests/testDatabase.js';

const database = createDatabase(resolveTestDatabaseUrls(process.env).appUrl, { max: 2 });
afterAll(() => database.close());
const app = createApp({ db: database.db });

describe('GET /api/v1/system/clock', () => {
  it("answers with the database server's time and today's business and Ethiopian dates", async () => {
    const before = Date.now();
    const res = await request(app).get('/api/v1/system/clock');
    const after = Date.now();

    expect(res.status).toBe(200);
    const clock = ClockResponseSchema.parse(res.body);
    const serverTime = Date.parse(clock.serverTime);
    expect(serverTime).toBeGreaterThanOrEqual(before - 2_000);
    expect(serverTime).toBeLessThanOrEqual(after + 2_000);
    expect(clock.timeZone).toBe('Africa/Addis_Ababa');
    expect(clock.businessDate).toBe(businessDate(new Date(clock.serverTime)));
    expect(clock.ethiopianDate).toEqual(toEthiopian(clock.businessDate));
  });
});

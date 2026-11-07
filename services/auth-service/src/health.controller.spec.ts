import { HealthController } from './health.controller.js';

// docker-compose probes GET /api/health and blocks the frontend on it, so this
// endpoint has to stay dependency-free: it must answer even while the database
// or the seeder is down (otherwise a sick dependency looks like a dead process
// and the whole stack refuses to come up).
describe('HealthController', () => {
  it('reports ok without touching any dependency', () => {
    const body = new HealthController().health();

    expect(body).toMatchObject({ status: 'ok', service: 'auth' });
    expect(body.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(Date.parse(body.time))).toBe(false);
  });
});

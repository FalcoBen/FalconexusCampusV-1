import { Controller, Get } from '@nestjs/common';

/**
 * Liveness endpoint used by the compose healthcheck, the gateway and the
 * future status page. Deliberately unauthenticated and
 * free of any dependency (no database round-trip) so a dependency outage never
 * marks the service as dead — readyness of the DB is a separate concern.
 */
@Controller('health')
export class HealthController {
  @Get()
  health() {
    return {
      status: 'ok',
      service: 'auth',
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString(),
    };
  }
}
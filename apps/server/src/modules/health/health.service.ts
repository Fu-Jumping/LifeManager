import { Inject, Injectable } from '@nestjs/common';
import {
  type AppEnvironment,
  APP_ENVIRONMENT,
} from '../../common/environment/environment';
import { SERVER_MODULES, SERVICE_NAME } from './health.constants';

@Injectable()
export class HealthService {
  constructor(
    @Inject(APP_ENVIRONMENT)
    private readonly environment: AppEnvironment,
  ) {}

  getStatus() {
    return {
      status: 'ok' as const,
      service: SERVICE_NAME,
      modules: [...SERVER_MODULES],
      http: this.environment.http,
      database: {
        kind: this.environment.database.kind,
        configured: this.environment.database.url !== null,
      },
      auth: {
        issuerConfigured: this.environment.auth.issuer !== null,
        audienceConfigured: this.environment.auth.audience !== null,
        jwksUrlConfigured: this.environment.auth.jwksUrl !== null,
      },
      time: new Date().toISOString(),
    };
  }
}

import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import {
  APP_ENVIRONMENT,
  type AppEnvironment,
} from '../../common/environment/environment';

// Keep Nest bootable before DATABASE_URL is wired, but fail fast if somebody
// accidentally executes real queries without configuring PostgreSQL.
const FALLBACK_DATABASE_URL =
  'postgresql://lifemanager:lifemanager@127.0.0.1:1/lifemanager';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(
    @Inject(APP_ENVIRONMENT)
    environment: AppEnvironment,
  ) {
    super({
      datasources: {
        db: {
          url: environment.database.url ?? FALLBACK_DATABASE_URL,
        },
      },
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

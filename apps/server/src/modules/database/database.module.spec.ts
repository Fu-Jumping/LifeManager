import { Test } from '@nestjs/testing';
import { EnvironmentModule } from '../../common/environment/environment.module';
import { DatabaseContractService } from './database-contract.service';
import { DatabaseModule } from './database.module';
import { PrismaService } from './prisma.service';

describe('DatabaseModule', () => {
  it('registers PrismaService and exposes the sync core schema contract', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [EnvironmentModule, DatabaseModule],
    }).compile();

    const prisma = moduleRef.get(PrismaService);
    const contract = moduleRef.get(DatabaseContractService);

    expect(prisma).toBeDefined();
    await expect(prisma.$disconnect()).resolves.toBeUndefined();
    expect(contract.getDefinition()).toEqual({
      provider: 'prisma',
      database: 'postgres',
      coreTables: ['users', 'devices', 'sync_records', 'sync_cursors'],
      syncRecordIdempotencyKey: ['userId', 'idempotencyKey'],
      syncRecordPullOrder: [
        'userId',
        'updatedAt',
        'recordId',
        'idempotencyKey',
      ],
      syncCursorScopeKey: ['userId', 'deviceId', 'scope'],
      syncCursorPosition: [
        'updatedAfter',
        'lastSeenId',
        'lastSeenIdempotencyKey',
      ],
      defaultCursorScope: 'default',
    });
    await expect(moduleRef.close()).resolves.toBeUndefined();
  });
});

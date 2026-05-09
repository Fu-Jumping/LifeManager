import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  SyncCursorScope,
  SyncDomain as PrismaSyncDomain,
  SyncRecordOperation as PrismaSyncRecordOperation,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { AuthContext } from '../auth/auth.types';
import type { SyncPullRequestDto } from './dto/sync-record-envelope.dto';

const PRISMA_SYNC_DOMAIN_DIET_FAVORITES =
  ((PrismaSyncDomain as Record<string, string | undefined>).DIET_FAVORITES ??
    'dietFavorites') as PrismaSyncDomain;

const DEFAULT_PULL_LIMIT = 100;
const MAX_PULL_LIMIT = 500;

type ContractSyncDomain =
  | 'tasks'
  | 'taskOccurrences'
  | 'journals'
  | 'habits'
  | 'habitRecords'
  | 'focusLogs'
  | 'userSettings'
  | 'sleepRecords'
  | 'dietRecords'
  | 'dietFavorites'
  | 'waterRecords'
  | 'courses'
  | 'courseExceptions'
  | 'semesters'
  | 'weeklyReviews';

type ContractSyncOperation = 'upsert' | 'delete';

type CursorSnapshot = {
  updatedAfter: string;
  lastSeenId: string | null;
  lastSeenIdempotencyKey: string | null;
};

const toContractDomain = (value: PrismaSyncDomain | ContractSyncDomain) => {
  switch (value) {
    case PrismaSyncDomain.TASKS:
    case 'tasks':
      return 'tasks';
    case PrismaSyncDomain.TASK_OCCURRENCES:
    case 'taskOccurrences':
      return 'taskOccurrences';
    case PrismaSyncDomain.JOURNALS:
    case 'journals':
      return 'journals';
    case PrismaSyncDomain.HABITS:
    case 'habits':
      return 'habits';
    case PrismaSyncDomain.HABIT_RECORDS:
    case 'habitRecords':
      return 'habitRecords';
    case PrismaSyncDomain.FOCUS_LOGS:
    case 'focusLogs':
      return 'focusLogs';
    case PrismaSyncDomain.USER_SETTINGS:
    case 'userSettings':
      return 'userSettings';
    case PrismaSyncDomain.SLEEP_RECORDS:
    case 'sleepRecords':
      return 'sleepRecords';
    case PrismaSyncDomain.DIET_RECORDS:
    case 'dietRecords':
      return 'dietRecords';
    case PRISMA_SYNC_DOMAIN_DIET_FAVORITES:
    case 'dietFavorites':
      return 'dietFavorites';
    case PrismaSyncDomain.WATER_RECORDS:
    case 'waterRecords':
      return 'waterRecords';
    case PrismaSyncDomain.COURSES:
    case 'courses':
      return 'courses';
    case PrismaSyncDomain.COURSE_EXCEPTIONS:
    case 'courseExceptions':
      return 'courseExceptions';
    case PrismaSyncDomain.SEMESTERS:
    case 'semesters':
      return 'semesters';
    case PrismaSyncDomain.WEEKLY_REVIEWS:
    case 'weeklyReviews':
      return 'weeklyReviews';
    default:
      throw new BadRequestException('Unsupported sync domain');
  }
};

const toContractOperation = (
  value: PrismaSyncRecordOperation | ContractSyncOperation,
) => {
  switch (value) {
    case PrismaSyncRecordOperation.UPSERT:
    case 'upsert':
      return 'upsert';
    case PrismaSyncRecordOperation.DELETE:
    case 'delete':
      return 'delete';
    default:
      throw new BadRequestException('Unsupported sync operation');
  }
};

const getRequestedCursor = (
  cursor: SyncPullRequestDto['cursor'],
): CursorSnapshot | null => {
  if (!cursor?.updatedAfter) {
    return null;
  }

  return {
    updatedAfter: cursor.updatedAfter,
    lastSeenId: cursor.lastSeenId ?? null,
    lastSeenIdempotencyKey: cursor.lastSeenIdempotencyKey ?? null,
  };
};

@Injectable()
export class SyncPullService {
  constructor(private readonly prisma: PrismaService) {}

  async pull(
    authContext: AuthContext,
    deviceId: string | undefined,
    input: SyncPullRequestDto,
  ) {
    const normalizedDeviceId = deviceId?.trim();
    if (!normalizedDeviceId) {
      throw new BadRequestException('x-device-id header is required');
    }

    const limit =
      typeof input.limit === 'number'
        ? Math.min(input.limit, MAX_PULL_LIMIT)
        : DEFAULT_PULL_LIMIT;
    const serverTime = new Date();

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: {
          authIssuer_authSubject: {
            authIssuer: authContext.issuer,
            authSubject: authContext.subject,
          },
        },
        select: {
          id: true,
        },
      });

      if (!user) {
        throw new ConflictException(
          'User must register a device before pulling sync records',
        );
      }

      const device = await tx.device.findUnique({
        where: {
          userId_id: {
            userId: user.id,
            id: normalizedDeviceId,
          },
        },
        select: {
          id: true,
        },
      });

      if (!device) {
        throw new ConflictException(
          'Device is not registered for the authenticated user',
        );
      }

      const records = await tx.syncRecord.findMany({
        where: {
          userId: user.id,
          ...(input.cursor?.updatedAfter
            ? {
                OR: [
                  {
                    updatedAt: {
                      gt: new Date(input.cursor.updatedAfter),
                    },
                  },
                  {
                    updatedAt: new Date(input.cursor.updatedAfter),
                    ...(input.cursor.lastSeenId
                      ? {
                          recordId: {
                            gt: input.cursor.lastSeenId,
                          },
                        }
                      : {}),
                  },
                  {
                    updatedAt: new Date(input.cursor.updatedAfter),
                    ...(input.cursor.lastSeenId
                      ? {
                          recordId: input.cursor.lastSeenId,
                        }
                      : {}),
                    ...(input.cursor.lastSeenIdempotencyKey
                      ? {
                          idempotencyKey: {
                            gt: input.cursor.lastSeenIdempotencyKey,
                          },
                        }
                      : {}),
                  },
                ],
              }
            : {}),
        },
        orderBy: [
          {
            updatedAt: 'asc',
          },
          {
            recordId: 'asc',
          },
          {
            idempotencyKey: 'asc',
          },
        ],
        take: limit,
        select: {
          domain: true,
          recordId: true,
          operation: true,
          payload: true,
          updatedAt: true,
          deletedAt: true,
          deviceId: true,
          idempotencyKey: true,
        },
      });

      const envelopes = records.map((record) => ({
        domain: toContractDomain(record.domain),
        recordId: record.recordId,
        operation: toContractOperation(record.operation),
        payload: record.payload,
        updatedAt: record.updatedAt.toISOString(),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deviceId: record.deviceId,
        idempotencyKey: record.idempotencyKey,
      }));

      const lastRecord = envelopes.at(-1);
      const effectiveCursor: CursorSnapshot | null = lastRecord
        ? {
            updatedAfter: lastRecord.updatedAt,
            lastSeenId: lastRecord.recordId,
            lastSeenIdempotencyKey: lastRecord.idempotencyKey,
          }
        : getRequestedCursor(input.cursor);

      await tx.device.update({
        where: {
          id: device.id,
        },
        data: {
          lastSeenAt: serverTime,
        },
      });

      if (effectiveCursor) {
        await tx.syncCursor.upsert({
          where: {
            userId_deviceId_scope: {
              userId: user.id,
              deviceId: device.id,
              scope: SyncCursorScope.DEFAULT,
            },
          },
          create: {
            userId: user.id,
            deviceId: device.id,
            scope: SyncCursorScope.DEFAULT,
            updatedAfter: new Date(effectiveCursor.updatedAfter),
            lastSeenId: effectiveCursor.lastSeenId,
            lastSeenIdempotencyKey: effectiveCursor.lastSeenIdempotencyKey,
          },
          update: {
            updatedAfter: new Date(effectiveCursor.updatedAfter),
            lastSeenId: effectiveCursor.lastSeenId,
            lastSeenIdempotencyKey: effectiveCursor.lastSeenIdempotencyKey,
          },
        });
      }

      return {
        records: envelopes,
        nextCursor: lastRecord
          ? {
              updatedAfter: lastRecord.updatedAt,
              lastSeenId: lastRecord.recordId,
              lastSeenIdempotencyKey: lastRecord.idempotencyKey,
            }
          : null,
        serverTime: serverTime.toISOString(),
      };
    });
  }
}

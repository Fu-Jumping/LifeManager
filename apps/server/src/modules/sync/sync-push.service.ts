import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  Prisma,
  SyncDomain as PrismaSyncDomain,
  SyncRecordOperation as PrismaSyncRecordOperation,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { AuthContext } from '../auth/auth.types';
import {
  type SyncPushRequestDto,
  type SyncRecordEnvelopeDto,
} from './dto/sync-record-envelope.dto';

const PRISMA_SYNC_DOMAIN_DIET_FAVORITES =
  ((PrismaSyncDomain as Record<string, string | undefined>).DIET_FAVORITES ??
    'dietFavorites') as PrismaSyncDomain;

const SYNC_DOMAIN_MAP = {
  tasks: PrismaSyncDomain.TASKS,
  taskOccurrences: PrismaSyncDomain.TASK_OCCURRENCES,
  journals: PrismaSyncDomain.JOURNALS,
  habits: PrismaSyncDomain.HABITS,
  habitRecords: PrismaSyncDomain.HABIT_RECORDS,
  focusLogs: PrismaSyncDomain.FOCUS_LOGS,
  userSettings: PrismaSyncDomain.USER_SETTINGS,
  sleepRecords: PrismaSyncDomain.SLEEP_RECORDS,
  dietRecords: PrismaSyncDomain.DIET_RECORDS,
  dietFavorites: PRISMA_SYNC_DOMAIN_DIET_FAVORITES,
  waterRecords: PrismaSyncDomain.WATER_RECORDS,
  courses: PrismaSyncDomain.COURSES,
  courseExceptions: PrismaSyncDomain.COURSE_EXCEPTIONS,
  semesters: PrismaSyncDomain.SEMESTERS,
  weeklyReviews: PrismaSyncDomain.WEEKLY_REVIEWS,
} as const;

const SYNC_OPERATION_MAP = {
  upsert: PrismaSyncRecordOperation.UPSERT,
  delete: PrismaSyncRecordOperation.DELETE,
} as const;

@Injectable()
export class SyncPushService {
  constructor(private readonly prisma: PrismaService) {}

  async push(authContext: AuthContext, input: SyncPushRequestDto) {
    const serverTime = new Date();
    if (input.records.length === 0) {
      return {
        acceptedCount: 0,
        serverTime: serverTime.toISOString(),
      };
    }

    const deviceId = input.records[0]?.deviceId;
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }

    if (input.records.some((record) => record.deviceId !== deviceId)) {
      throw new BadRequestException(
        'All sync records in one push request must belong to the same device',
      );
    }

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
          'User must register a device before pushing sync records',
        );
      }

      const device = await tx.device.findUnique({
        where: {
          userId_id: {
            userId: user.id,
            id: deviceId,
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

      const inserted = await tx.syncRecord.createMany({
        data: input.records.map((record) =>
          this.toCreateManyInput(user.id, device.id, record, serverTime),
        ),
        skipDuplicates: true,
      });

      await tx.device.update({
        where: {
          id: device.id,
        },
        data: {
          lastSeenAt: serverTime,
        },
      });

      return {
        acceptedCount: inserted.count,
        serverTime: serverTime.toISOString(),
      };
    });
  }

  private toCreateManyInput(
    userId: string,
    deviceId: string,
    record: SyncRecordEnvelopeDto,
    createdAt: Date,
  ): Prisma.SyncRecordCreateManyInput {
    const payload =
      record.operation === 'delete'
        ? Prisma.DbNull
        : ((record.payload ?? Prisma.DbNull) as Prisma.InputJsonValue);

    return {
      userId,
      deviceId,
      domain: SYNC_DOMAIN_MAP[record.domain],
      recordId: record.recordId,
      operation: SYNC_OPERATION_MAP[record.operation],
      payload,
      updatedAt: new Date(record.updatedAt),
      deletedAt:
        record.operation === 'delete'
          ? new Date(record.deletedAt ?? record.updatedAt)
          : record.deletedAt
            ? new Date(record.deletedAt)
            : null,
      idempotencyKey: record.idempotencyKey,
      createdAt,
    };
  }
}

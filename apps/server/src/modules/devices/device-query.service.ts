import { Injectable } from '@nestjs/common';
import { SyncCursorScope } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { AuthContext } from '../auth/auth.types';

export interface DeviceSyncCursorSnapshot {
  updatedAfter: string | null;
  lastSeenId: string | null;
  lastSeenIdempotencyKey: string | null;
  recordedAt: string;
}

export interface RegisteredDeviceSnapshot {
  deviceId: string;
  platform: string | null;
  appVersion: string | null;
  registeredAt: string;
  lastSeenAt: string | null;
  syncCursor: DeviceSyncCursorSnapshot | null;
}

@Injectable()
export class DeviceQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(authContext: AuthContext): Promise<RegisteredDeviceSnapshot[]> {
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
        return [];
      }

      const devices = await tx.device.findMany({
        where: {
          userId: user.id,
        },
        orderBy: [
          {
            registeredAt: 'desc',
          },
        ],
        select: {
          id: true,
          platform: true,
          appVersion: true,
          registeredAt: true,
          lastSeenAt: true,
          syncCursors: {
            where: {
              scope: SyncCursorScope.DEFAULT,
            },
            orderBy: [
              {
                updatedAt: 'desc',
              },
            ],
            take: 1,
            select: {
              updatedAfter: true,
              lastSeenId: true,
              lastSeenIdempotencyKey: true,
              updatedAt: true,
            },
          },
        },
      });

      return devices.map((device) => {
        const latestCursor = device.syncCursors[0] ?? null;

        return {
          deviceId: device.id,
          platform: device.platform,
          appVersion: device.appVersion,
          registeredAt: device.registeredAt.toISOString(),
          lastSeenAt: device.lastSeenAt?.toISOString() ?? null,
          syncCursor: latestCursor
            ? {
                updatedAfter: latestCursor.updatedAfter?.toISOString() ?? null,
                lastSeenId: latestCursor.lastSeenId,
                lastSeenIdempotencyKey: latestCursor.lastSeenIdempotencyKey,
                recordedAt: latestCursor.updatedAt.toISOString(),
              }
            : null,
        };
      });
    });
  }
}

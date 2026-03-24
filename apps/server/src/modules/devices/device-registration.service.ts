import {
  ConflictException,
  Injectable,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { AuthContext } from '../auth/auth.types';
import type { RegisterDeviceDto } from './dto/register-device.dto';

export interface DeviceRegistrationResult {
  userId: string;
  deviceId: string;
  platform: string | null;
  appVersion: string | null;
  registeredAt: string;
  lastSeenAt: string;
}

@Injectable()
export class DeviceRegistrationService {
  constructor(private readonly prisma: PrismaService) {}

  async register(
    authContext: AuthContext,
    input: RegisterDeviceDto,
  ): Promise<DeviceRegistrationResult> {
    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.upsert({
        where: {
          authIssuer_authSubject: {
            authIssuer: authContext.issuer,
            authSubject: authContext.subject,
          },
        },
        update: {},
        create: {
          authIssuer: authContext.issuer,
          authSubject: authContext.subject,
        },
        select: {
          id: true,
        },
      });

      const existingDevice = await tx.device.findUnique({
        where: {
          id: input.deviceId,
        },
        select: {
          userId: true,
        },
      });

      if (existingDevice && existingDevice.userId !== user.id) {
        throw new ConflictException(
          'Device is already registered to another user',
        );
      }

      const device = await tx.device.upsert({
        where: {
          id: input.deviceId,
        },
        update: {
          userId: user.id,
          ...(input.platform ? { platform: input.platform } : {}),
          ...(input.appVersion ? { appVersion: input.appVersion } : {}),
          lastSeenAt: now,
        },
        create: {
          id: input.deviceId,
          userId: user.id,
          ...(input.platform ? { platform: input.platform } : {}),
          ...(input.appVersion ? { appVersion: input.appVersion } : {}),
          registeredAt: now,
          lastSeenAt: now,
        },
        select: {
          id: true,
          platform: true,
          appVersion: true,
          registeredAt: true,
          lastSeenAt: true,
        },
      });

      return {
        userId: user.id,
        device,
      };
    });

    return {
      userId: result.userId,
      deviceId: result.device.id,
      platform: result.device.platform,
      appVersion: result.device.appVersion,
      registeredAt: result.device.registeredAt.toISOString(),
      lastSeenAt: result.device.lastSeenAt?.toISOString() ?? now.toISOString(),
    };
  }
}

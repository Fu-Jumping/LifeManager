import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { AuthContext } from '../auth/auth.types';

@Injectable()
export class DeviceRemovalService {
  constructor(private readonly prisma: PrismaService) {}

  async remove(
    authContext: AuthContext,
    deviceId: string,
    activeDeviceId?: string,
  ): Promise<void> {
    const normalizedDeviceId = deviceId.trim();
    const normalizedActiveDeviceId = activeDeviceId?.trim();

    if (
      normalizedActiveDeviceId &&
      normalizedActiveDeviceId === normalizedDeviceId
    ) {
      throw new ConflictException('The active device cannot remove itself');
    }

    await this.prisma.$transaction(async (tx) => {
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
        throw new NotFoundException('Device not found');
      }

      const deleted = await tx.device.deleteMany({
        where: {
          userId: user.id,
          id: normalizedDeviceId,
        },
      });

      if (deleted.count === 0) {
        throw new NotFoundException('Device not found');
      }
    });
  }
}

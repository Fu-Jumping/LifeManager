import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DeviceQueryService } from './device-query.service';
import { DeviceRegistrationService } from './device-registration.service';
import { DeviceRemovalService } from './device-removal.service';
import { DevicesController } from './devices.controller';

@Module({
  imports: [AuthModule],
  controllers: [DevicesController],
  providers: [
    DeviceQueryService,
    DeviceRegistrationService,
    DeviceRemovalService,
  ],
  exports: [
    DeviceQueryService,
    DeviceRegistrationService,
    DeviceRemovalService,
  ],
})
export class DevicesModule {}

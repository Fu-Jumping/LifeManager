import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DeviceRegistrationService } from './device-registration.service';
import { DevicesController } from './devices.controller';

@Module({
  imports: [AuthModule],
  controllers: [DevicesController],
  providers: [DeviceRegistrationService],
  exports: [DeviceRegistrationService],
})
export class DevicesModule {}

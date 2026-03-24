import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { BearerAuthGuard } from '../auth/bearer-auth.guard';
import { CurrentAuth } from '../auth/current-auth.decorator';
import type { AuthContext } from '../auth/auth.types';
import { DeviceRegistrationService } from './device-registration.service';
import { RegisterDeviceDto } from './dto/register-device.dto';

@Controller('devices')
export class DevicesController {
  constructor(
    private readonly deviceRegistrationService: DeviceRegistrationService,
  ) {}

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(BearerAuthGuard)
  register(
    @CurrentAuth() authContext: AuthContext,
    @Body() input: RegisterDeviceDto,
  ) {
    return this.deviceRegistrationService.register(authContext, input);
  }
}

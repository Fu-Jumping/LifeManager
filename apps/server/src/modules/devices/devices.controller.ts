import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { BearerAuthGuard } from '../auth/bearer-auth.guard';
import { CurrentAuth } from '../auth/current-auth.decorator';
import type { AuthContext } from '../auth/auth.types';
import { DeviceQueryService } from './device-query.service';
import { DeviceRegistrationService } from './device-registration.service';
import { DeviceRemovalService } from './device-removal.service';
import { RegisterDeviceDto } from './dto/register-device.dto';

@Controller('devices')
export class DevicesController {
  constructor(
    private readonly deviceQueryService: DeviceQueryService,
    private readonly deviceRegistrationService: DeviceRegistrationService,
    private readonly deviceRemovalService: DeviceRemovalService,
  ) {}

  @Get()
  @UseGuards(BearerAuthGuard)
  list(@CurrentAuth() authContext: AuthContext) {
    return this.deviceQueryService.list(authContext);
  }

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(BearerAuthGuard)
  register(
    @CurrentAuth() authContext: AuthContext,
    @Body() input: RegisterDeviceDto,
  ) {
    return this.deviceRegistrationService.register(authContext, input);
  }

  @Delete(':deviceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(BearerAuthGuard)
  async remove(
    @CurrentAuth() authContext: AuthContext,
    @Param('deviceId') deviceId: string,
    @Headers('x-device-id') activeDeviceId: string | undefined,
  ) {
    await this.deviceRemovalService.remove(
      authContext,
      deviceId,
      activeDeviceId,
    );
  }
}

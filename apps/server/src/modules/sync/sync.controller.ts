import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { BearerAuthGuard } from '../auth/bearer-auth.guard';
import { CurrentAuth } from '../auth/current-auth.decorator';
import type { AuthContext } from '../auth/auth.types';
import {
  SyncPullRequestDto,
  SyncPushRequestDto,
} from './dto/sync-record-envelope.dto';
import { SyncPullService } from './sync-pull.service';
import { SyncPushService } from './sync-push.service';

@Controller('sync')
export class SyncController {
  constructor(
    private readonly syncPushService: SyncPushService,
    private readonly syncPullService: SyncPullService,
  ) {}

  @Post('push')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(BearerAuthGuard)
  push(
    @CurrentAuth() authContext: AuthContext,
    @Body() input: SyncPushRequestDto,
  ) {
    return this.syncPushService.push(authContext, input);
  }

  @Post('pull')
  @HttpCode(HttpStatus.OK)
  @UseGuards(BearerAuthGuard)
  pull(
    @CurrentAuth() authContext: AuthContext,
    @Headers('x-device-id') deviceId: string | undefined,
    @Body() input: SyncPullRequestDto,
  ) {
    return this.syncPullService.pull(authContext, deviceId, input);
  }
}

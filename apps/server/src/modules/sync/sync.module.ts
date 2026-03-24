import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SyncController } from './sync.controller';
import { SyncPullService } from './sync-pull.service';
import { SyncPushService } from './sync-push.service';

@Module({
  imports: [AuthModule],
  controllers: [SyncController],
  providers: [SyncPushService, SyncPullService],
  exports: [SyncPushService, SyncPullService],
})
export class SyncModule {}

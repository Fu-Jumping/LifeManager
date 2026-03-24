import { Module } from '@nestjs/common';
import { BearerAuthGuard } from './bearer-auth.guard';
import { ManagedAuthService } from './auth.service';

@Module({
  providers: [ManagedAuthService, BearerAuthGuard],
  exports: [ManagedAuthService, BearerAuthGuard],
})
export class AuthModule {}

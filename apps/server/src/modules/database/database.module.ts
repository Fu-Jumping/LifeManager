import { Global, Module } from '@nestjs/common';
import { DatabaseContractService } from './database-contract.service';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [DatabaseContractService, PrismaService],
  exports: [DatabaseContractService, PrismaService],
})
export class DatabaseModule {}

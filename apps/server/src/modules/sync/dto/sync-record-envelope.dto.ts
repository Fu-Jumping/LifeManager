import { Type } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  MinLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const SYNC_DOMAINS = [
  'tasks',
  'taskOccurrences',
  'journals',
  'habits',
  'habitRecords',
  'focusLogs',
  'userSettings',
  'sleepRecords',
  'dietRecords',
  'dietFavorites',
  'waterRecords',
  'courses',
  'courseExceptions',
  'semesters',
  'weeklyReviews',
] as const;

export const SYNC_RECORD_OPERATIONS = ['upsert', 'delete'] as const;

export class SyncRecordEnvelopeDto {
  @IsString()
  @IsIn(SYNC_DOMAINS)
  domain!: (typeof SYNC_DOMAINS)[number];

  @IsString()
  @MinLength(1)
  recordId!: string;

  @IsString()
  @IsIn(SYNC_RECORD_OPERATIONS)
  operation!: (typeof SYNC_RECORD_OPERATIONS)[number];

  @IsOptional()
  payload!: unknown;

  @IsISO8601()
  updatedAt!: string;

  @IsOptional()
  @IsISO8601()
  deletedAt?: string | null;

  @IsString()
  @MinLength(1)
  deviceId!: string;

  @IsString()
  @MinLength(1)
  idempotencyKey!: string;
}

export class SyncPushRequestDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SyncRecordEnvelopeDto)
  records!: SyncRecordEnvelopeDto[];
}

export class SyncCursorDto {
  @IsOptional()
  @IsISO8601()
  updatedAfter!: string | null;

  @IsOptional()
  @IsString()
  @MinLength(1)
  lastSeenId!: string | null;

  @IsOptional()
  @IsString()
  @MinLength(1)
  lastSeenIdempotencyKey?: string | null;
}

export class SyncPullRequestDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => SyncCursorDto)
  cursor!: SyncCursorDto | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;
}

import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export const DEVICE_PLATFORMS = ['desktop', 'mobile'] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class RegisterDeviceDto {
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  deviceId!: string;

  @Transform(trimString)
  @IsOptional()
  @IsString()
  @IsIn(DEVICE_PLATFORMS)
  platform?: DevicePlatform;

  @Transform(trimString)
  @IsOptional()
  @IsString()
  @MaxLength(64)
  appVersion?: string;
}

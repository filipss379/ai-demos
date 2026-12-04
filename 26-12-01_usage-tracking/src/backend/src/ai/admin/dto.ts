import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PROVIDERS, type ProviderName } from '../entities/index.js';

export class PriceDto {
  @IsNumber() @Min(0) inputPerMillionUsd: number;
  @IsNumber() @Min(0) cachedInputPerMillionUsd: number;
  /** Null or missing: cache writes are priced as input. */
  @IsOptional() @IsNumber() @Min(0) cacheWritePerMillionUsd?: number | null;
  @IsNumber() @Min(0) outputPerMillionUsd: number;
}

export class CreateModelDto {
  @IsIn(PROVIDERS) provider: ProviderName;
  @IsString() @IsNotEmpty() @MaxLength(100) name: string;
  @IsString() @IsNotEmpty() @MaxLength(100) displayName: string;
  @IsOptional() @IsInt() sortOrder?: number;
  @IsOptional() @IsDateString() validFrom?: string;
  @IsOptional() @IsDateString() validTo?: string | null;
  /** Without a price the model is not offered. */
  @IsOptional() @ValidateNested() @Type(() => PriceDto) price?: PriceDto;
}

export class UpdateModelDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) displayName?: string;
  @IsOptional() @IsInt() sortOrder?: number;
  @IsOptional() @IsDateString() validFrom?: string;
  /** Planned retirement; null clears it. */
  @IsOptional() @IsDateString() validTo?: string | null;
}

export class TeamLimitsDto {
  /** Null blocks the team. */
  @IsOptional() @IsNumber() @Min(0) monthlyLimitUsd?: number | null;
  /** Null = the configured default. */
  @IsOptional() @IsInt() @Min(1) teamRpm?: number | null;
  @IsOptional() @IsInt() @Min(1) teamTpm?: number | null;
  @IsOptional() @IsInt() @Min(1) userRpm?: number | null;
  @IsOptional() @IsInt() @Min(1) userTpm?: number | null;
}

export class TeamModelsDto {
  @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) modelIds: string[];
}

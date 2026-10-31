import { IsString, IsOptional } from 'class-validator';

export class TwoFactorSetupDto {
  @IsString()
  @IsOptional()
  password?: string;
}
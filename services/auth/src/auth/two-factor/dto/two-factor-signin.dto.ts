import { IsString, IsNotEmpty, Length, IsInt } from 'class-validator';

export class TwoFactorSigninDto {
  @IsInt()
  @IsNotEmpty()
  userId: number;

  @IsString()
  @IsNotEmpty()
  @Length(6, 6, { message: 'The 2FA code must be exactly 6 digits.' })
  code: string;
}
import { IsString, IsNotEmpty, Length } from "class-validator";

export class TwoFactorCodeDto {
    @IsString()
    @IsNotEmpty()
    @Length(6, 20, { message: 'Code must be a valid 2FA code or backup code.' })
    code: string;
}
import { Transform } from 'class-transformer';
import { IsString, IsEmail, IsNotEmpty, MinLength, MaxLength, Matches } from 'class-validator';

export class SignUpDto {
  @IsString()
  @IsNotEmpty({ message: 'Username is required!' })
  @Matches(/^[A-Za-z0-9_-]{3,32}$/, {
    message: 'Username must be 3-32 characters: letters, numbers, _ or -',
  })
  username: string;

  // @IsString()
  // @IsNotEmpty({ message: 'Role title is required!' })
  // @MaxLength(40)
  // roleTitle: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail({}, { message: 'Invalid email format' })
  @IsNotEmpty({ message: 'Email is required!' })
  @MaxLength(254)
  email: string;

  @IsString()
  @IsNotEmpty({ message: 'Password is required!' })
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @MaxLength(128)
  password: string;
}
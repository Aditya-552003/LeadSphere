import { IsNotEmpty, IsOptional, IsString, Length } from 'class-validator';

export class VerifyMfaDto {
  @IsString()
  @IsOptional()
  user_id?: string;

  @IsString()
  @IsOptional()
  mfa_challenge_token?: string;

  @IsString()
  @IsNotEmpty()
  @Length(6, 6, { message: 'MFA token must be exactly 6 digits' })
  totp_code: string;
}

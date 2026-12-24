import { IsDefined, IsEmail, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class LoginDto { @IsEmail() email: string; @IsString() @MinLength(1) @MaxLength(200) password: string }
export class MfaLoginDto { @IsString() @MinLength(10) mfaToken: string; @IsString() @MinLength(6) @MaxLength(20) code: string }
export class CodeDto { @IsString() @MinLength(6) @MaxLength(20) code: string }
export class DisableMfaDto { @IsString() @MaxLength(200) password: string; @IsString() @MinLength(6) @MaxLength(20) code: string }
export class ReasonDto { @IsString() @MinLength(3) @MaxLength(500) reason: string }
export class SettingDto { @IsDefined() value: unknown; @IsString() @MinLength(3) @MaxLength(500) reason: string }
export class RefreshDto { @IsString() @MinLength(10) refreshToken: string }
export class CreateBranchDto { @IsString() @MinLength(1) @MaxLength(20) code: string; @IsString() @MinLength(1) @MaxLength(120) name: string }
export class CreateDepartmentDto { @IsString() @MinLength(1) @MaxLength(120) name: string; @IsOptional() @IsUUID() branchId?: string }
export class CreateUserDto {
  @IsEmail() email: string; @IsString() @MinLength(2) @MaxLength(120) fullName: string;
  @IsString() @MaxLength(200) password: string; @IsOptional() @IsIn(['dz', 'ar', 'fr', 'en']) language?: string;
}
export class StatusDto { @IsIn(['active', 'suspended']) status: 'active' | 'suspended'; @IsString() @MinLength(3) @MaxLength(500) reason: string }
export class LanguageDto { @IsIn(['dz', 'ar', 'fr', 'en']) language: string }
export class RoleRequestDto {
  @IsUUID() userId: string; @IsString() @MaxLength(50) roleCode: string;
  @IsIn(['company', 'branch', 'department']) scopeType: 'company' | 'branch' | 'department';
  @IsOptional() @IsUUID() scopeId?: string; @IsString() @MinLength(3) @MaxLength(500) reason: string;
}
export class DecisionDto { @IsIn(['approved', 'rejected']) decision: 'approved' | 'rejected'; @IsOptional() @IsString() @MaxLength(500) comment?: string }

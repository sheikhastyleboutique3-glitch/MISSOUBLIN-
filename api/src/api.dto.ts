import { IsDefined, IsEmail, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @IsOptional() @IsString() @MaxLength(200) email?: string;
  @IsOptional() @IsString() @MaxLength(200) identifier?: string;
  @IsString() @MinLength(1) @MaxLength(200) password: string;
}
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

// ---- commerce ----
import { IsBoolean, IsInt, IsNumber, Matches, Max, Min, ValidateNested, IsDateString } from 'class-validator';
import { Type } from 'class-transformer';
export class RegisterCustomerDto { @IsString() @MaxLength(30) phone: string; @IsString() @MinLength(2) @MaxLength(120) fullName: string; @IsString() @MaxLength(200) password: string; @IsOptional() @IsIn(['dz', 'ar', 'fr', 'en']) language?: string }
export class PhoneDto { @IsString() @MaxLength(30) phone: string }
export class VerifyPhoneDto { @IsString() @MaxLength(30) phone: string; @IsString() @Matches(/^\d{6}$/) code: string }
export class AddressDto {
  @IsString() @MaxLength(60) label: string; @IsString() @MaxLength(80) wilaya: string; @IsString() @MaxLength(80) commune: string;
  @IsString() @MaxLength(200) street: string; @IsOptional() @IsString() @MaxLength(300) details?: string;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) lat?: number; @IsOptional() @IsNumber() @Min(-180) @Max(180) lng?: number; @IsOptional() @IsBoolean() isDefault?: boolean;
}
export class CartItemDto { @IsUUID() productId: string; @IsOptional() @IsUUID() variantId?: string; @IsInt() @Min(0) @Max(99) qty: number }
export class CheckoutDto {
  @IsUUID() addressId: string; @IsOptional() @IsUUID() branchId?: string; @IsOptional() @IsDateString() scheduledFor?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string; @IsIn(['cod']) paymentMethod: 'cod';
}
export class TransitionDto { @IsString() @MaxLength(30) to: string; @IsOptional() @IsString() @MaxLength(500) reason?: string }
export class RegisterMerchantDto {
  @IsString() @MinLength(2) @MaxLength(150) businessName: string; @IsString() @MinLength(2) @MaxLength(120) ownerName: string;
  @IsEmail() email: string; @IsString() @MaxLength(30) phone: string; @IsString() @MaxLength(200) password: string;
  @IsOptional() @IsString() @MaxLength(50) categoryCode?: string; @IsOptional() @IsString() @MaxLength(50) registrationNo?: string;
}
export class BranchDto {
  @IsString() @MaxLength(120) name: string; @IsString() @MaxLength(80) wilaya: string; @IsString() @MaxLength(80) commune: string; @IsString() @MaxLength(200) street: string;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) lat?: number; @IsOptional() @IsNumber() @Min(-180) @Max(180) lng?: number;
}
export class AcceptingDto { @IsBoolean() accepting: boolean }
export class ProductDto {
  @IsString() @MinLength(1) @MaxLength(150) name: string; @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100000000) basePrice: number; @IsOptional() @IsBoolean() trackStock?: boolean; @IsOptional() @IsInt() @Min(0) stockQty?: number;
}
export class ProductUpdateDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(150) name?: string; @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100000000) basePrice?: number; @IsOptional() @IsBoolean() trackStock?: boolean;
  @IsOptional() @IsInt() @Min(0) stockQty?: number; @IsOptional() @IsBoolean() active?: boolean;
}
export class VariantDto { @IsString() @MaxLength(100) name: string; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) price: number; @IsOptional() @IsInt() @Min(0) stockQty?: number }
export class Names { @IsString() @MinLength(1) dz: string; @IsString() @MinLength(1) ar: string; @IsString() @MinLength(1) fr: string; @IsString() @MinLength(1) en: string }
export class CategoryDto { @IsString() @Matches(/^[a-z][a-z0-9_]{1,40}$/) code: string; @ValidateNested() @Type(() => Names) names: Names; @IsOptional() @IsInt() sort?: number }
export class MerchantDecisionDto {
  @IsIn(['approved', 'rejected', 'suspended']) status: 'approved' | 'rejected' | 'suspended'; @IsString() @MinLength(3) @MaxLength(500) reason: string;
  @IsOptional() @IsNumber() @Min(0) @Max(100) commissionRate?: number;
}

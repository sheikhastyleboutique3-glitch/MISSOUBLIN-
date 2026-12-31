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
/** With the X-App header the refresh token comes from the httpOnly cookie, so the body may be empty. */
export class OptionalRefreshDto { @IsOptional() @IsString() @MinLength(10) refreshToken?: string }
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
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNumber, Matches, Max, Min, ValidateNested, IsDateString } from 'class-validator';
import { Type } from 'class-transformer';
export class RegisterCustomerDto { @IsString() @MaxLength(30) phone: string; @IsString() @MinLength(2) @MaxLength(120) fullName: string; @IsString() @MaxLength(200) password: string; @IsOptional() @IsIn(['dz', 'ar', 'fr', 'en']) language?: string }
export class ResetWithCodeDto { @IsString() @MaxLength(30) phone: string; @Matches(/^\d{6}$/) code: string; @IsString() @MaxLength(200) password: string }
export class ResetWithLinkDto { @IsString() @MinLength(20) @MaxLength(200) token: string; @IsString() @MaxLength(200) password: string }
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
  @IsOptional() @IsString() @MaxLength(500) notes?: string; @IsIn(['cod']) paymentMethod: 'cod'; @IsOptional() @IsString() @MaxLength(40) couponCode?: string;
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

// ---- logistics ----
export class RegisterDriverDto {
  @IsString() @MinLength(2) @MaxLength(120) fullName: string; @IsString() @MaxLength(30) phone: string; @IsOptional() @IsEmail() email?: string;
  @IsString() @MaxLength(200) password: string; @IsIn(['bicycle', 'motorcycle', 'car', 'van']) vehicleType: string;
}
export class DriverDecisionDto {
  @IsIn(['approved', 'rejected', 'suspended']) status: 'approved' | 'rejected' | 'suspended'; @IsString() @MinLength(3) @MaxLength(500) reason: string;
  @IsOptional() @IsUUID() zoneId?: string; @IsOptional() @IsInt() @Min(1) @Max(20) maxActive?: number;
}
export class ZoneDto { @IsString() @MinLength(2) @MaxLength(80) name: string; @ArrayMaxSize(70) @IsString({ each: true }) @MaxLength(80, { each: true }) wilayas: string[] }
export class AvailabilityDto { @IsIn(['offline', 'available']) availability: 'offline' | 'available' }
export class LocationDto { @IsNumber() @Min(-90) @Max(90) lat: number; @IsNumber() @Min(-180) @Max(180) lng: number }
export class PickupDto { @IsString() @MaxLength(30) trackingNo: string; @IsOptional() @IsNumber() @Min(-90) @Max(90) lat?: number; @IsOptional() @IsNumber() @Min(-180) @Max(180) lng?: number }
export class DeliverDto { @IsString() @Matches(/^\d{4}$/) code: string; @IsOptional() @IsNumber() @Min(-90) @Max(90) lat?: number; @IsOptional() @IsNumber() @Min(-180) @Max(180) lng?: number }
export class ReasonOnlyDto { @IsString() @MinLength(3) @MaxLength(500) reason: string; @IsOptional() @IsNumber() lat?: number; @IsOptional() @IsNumber() lng?: number }
export class AssignDto { @IsOptional() @IsUUID() driverId?: string; @IsOptional() @IsString() @MaxLength(500) reason?: string }
export class ReviewDto { @IsInt() @Min(1) @Max(5) rating: number; @IsOptional() @IsString() @MaxLength(1000) comment?: string }
export class VehicleDto { @IsIn(['bicycle', 'motorcycle', 'car', 'van']) type: string; @IsString() @MinLength(3) @MaxLength(30) plate: string; @IsOptional() @IsString() @MaxLength(100) makeModel?: string; @IsOptional() @IsInt() @Min(0) mileageKm?: number }
export class VehicleDocDto { @IsIn(['registration', 'insurance', 'permit', 'inspection']) kind: string; @IsOptional() @IsString() @MaxLength(60) number?: string; @IsDateString() expiresOn: string }
export class VehicleAssignDto { @IsUUID() driverId: string }
export class MaintenanceDto { @IsIn(['maintenance', 'repair', 'fuel', 'accident', 'inspection']) kind: string; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) cost: number; @IsOptional() @IsInt() @Min(0) odometerKm?: number; @IsOptional() @IsString() @MaxLength(500) notes?: string }

// ---- inventory ----
export class WarehouseDto { @IsString() @MinLength(2) @MaxLength(30) code: string; @IsString() @MinLength(2) @MaxLength(120) name: string; @IsOptional() @IsUUID() branchId?: string }
export class LocationCodeDto { @IsString() @MinLength(1) @MaxLength(30) code: string }
export class ItemDto {
  @IsString() @MinLength(1) @MaxLength(40) sku: string; @IsString() @MinLength(2) @MaxLength(150) name: string; @IsOptional() @IsString() @MaxLength(60) barcode?: string;
  @IsOptional() @IsString() @MaxLength(20) unit?: string; @IsOptional() @IsBoolean() trackBatches?: boolean; @IsOptional() @IsBoolean() trackExpiry?: boolean;
}
export class LevelsDto { @IsUUID() warehouseId: string; @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) min: number; @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) max?: number }
export class ReceiptDto {
  @IsUUID() warehouseId: string; @IsOptional() @IsUUID() locationId?: string; @IsUUID() itemId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(1e9) qty: number; @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(1e9) unitCost: number;
  @IsOptional() @IsString() @MaxLength(60) batchNo?: string; @IsOptional() @IsDateString() expiresOn?: string; @IsOptional() @IsIn(['receipt', 'return']) kind?: 'receipt' | 'return';
  @IsString() @MinLength(3) @MaxLength(300) reason: string; @IsOptional() @IsString() @MaxLength(60) refType?: string; @IsOptional() @IsString() @MaxLength(100) refId?: string;
}
export class IssueDto { @IsUUID() warehouseId: string; @IsUUID() itemId: string; @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(1e9) qty: number; @IsOptional() @IsUUID() lotId?: string; @IsString() @MinLength(3) @MaxLength(300) reason: string }
export class TransferDto {
  @IsUUID() fromWarehouseId: string; @IsUUID() toWarehouseId: string; @IsOptional() @IsUUID() toLocationId?: string; @IsUUID() itemId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(1e9) qty: number; @IsString() @MinLength(3) @MaxLength(300) reason: string;
}
export class AdjustmentDto {
  @IsUUID() warehouseId: string; @IsUUID() itemId: string; @IsOptional() @IsUUID() lotId?: string; @IsIn(['damage', 'missing', 'correction']) kind: 'damage' | 'missing' | 'correction';
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(-1e9) @Max(1e9) qtyDelta: number; @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) unitCost?: number; @IsString() @MinLength(3) @MaxLength(300) reason: string;
}
export class StartCountDto { @IsUUID() warehouseId: string }
export class CountLine { @IsUUID() lotId: string; @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) countedQty: number }
export class CountLinesDto { @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => CountLine) lines: CountLine[] }

// ---- support / CRM ----
const CATS = ['order_problem', 'delivery_delay', 'missing_parcel', 'damaged_goods', 'payment', 'refund', 'merchant_complaint', 'driver_complaint', 'account_problem', 'technical_issue', 'other'];
export class TicketDto { @IsIn(CATS) category: string; @IsString() @MinLength(3) @MaxLength(150) subject: string; @IsString() @MinLength(5) @MaxLength(3000) description: string; @IsOptional() @IsUUID() orderId?: string }
export class StaffTicketDto extends TicketDto { @IsUUID() requesterId: string; @IsOptional() @IsIn(['phone', 'staff']) channel?: 'phone' | 'staff'; @IsOptional() @IsIn(['low', 'normal', 'high', 'urgent']) priority?: string }
export class CommentDto { @IsString() @MinLength(1) @MaxLength(3000) body: string }
export class StaffCommentDto extends CommentDto { @IsOptional() @IsBoolean() internal?: boolean }
export class RateDto { @IsInt() @Min(1) @Max(5) rating: number; @IsOptional() @IsString() @MaxLength(1000) comment?: string }
export class AssignTicketDto { @IsUUID() assigneeId: string; @IsOptional() @IsString() @MaxLength(300) reason?: string }
export class TicketStatusDto { @IsIn(['in_progress', 'waiting_customer', 'escalated', 'resolved', 'closed']) status: 'in_progress' | 'waiting_customer' | 'escalated' | 'resolved' | 'closed'; @IsOptional() @IsString() @MaxLength(2000) note?: string }
export class PriorityDto { @IsIn(['low', 'normal', 'high', 'urgent']) priority: string }
export class RefundRequestDto { @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1e9) amount: number; @IsString() @MinLength(5) @MaxLength(500) reason: string }
export class NoteDto { @IsString() @MinLength(1) @MaxLength(3000) body: string }
export class FollowupDto { @IsDateString() dueAt: string; @IsString() @MinLength(3) @MaxLength(500) note: string; @IsOptional() @IsUUID() assignedTo?: string }
export class ConsentDto { @IsBoolean() consent: boolean }

// ---- chat, knowledge base, calls ----
export class ChatMessageDto { @IsString() @MinLength(1) @MaxLength(2000) body: string }
export class ChatTransferDto { @IsUUID() assigneeId: string; @IsString() @MinLength(3) @MaxLength(300) reason: string }
export class ChatToTicketDto { @IsIn(CATS) category: string; @IsOptional() @IsString() @MaxLength(150) subject?: string }
export class CloseChatDto { @IsIn(['resolved', 'no_response', 'ticket_created', 'other']) outcome: string; @IsOptional() @IsString() @MaxLength(500) note?: string }
export class KbDto { @IsIn(['dz', 'ar', 'fr', 'en']) language: string; @IsString() @MinLength(3) @MaxLength(150) title: string; @IsString() @MinLength(10) @MaxLength(5000) body: string; @IsOptional() @IsString() @MaxLength(500) keywords?: string }
export class KbUpdateDto { @IsOptional() @IsString() @MinLength(3) @MaxLength(150) title?: string; @IsOptional() @IsString() @MinLength(10) @MaxLength(5000) body?: string; @IsOptional() @IsString() @MaxLength(500) keywords?: string; @IsOptional() @IsBoolean() active?: boolean }
export class CallDto {
  @IsIn(['inbound', 'outbound']) direction: string; @IsString() @MaxLength(30) phone: string;
  @IsIn(['answered', 'no_answer', 'busy', 'voicemail', 'callback_requested', 'resolved', 'escalated']) outcome: string;
  @IsOptional() @IsInt() @Min(0) @Max(86400) durationSec?: number; @IsOptional() @IsUUID() ticketId?: string; @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}
export class CallbackDto { @IsString() @MaxLength(30) phone: string; @IsDateString() dueAt: string; @IsOptional() @IsString() @MaxLength(500) notes?: string; @IsOptional() @IsUUID() assignedTo?: string }
export class CompleteCallbackDto { @IsOptional() @IsString() @MaxLength(500) notes?: string }

// ---- HR ----
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export class PositionDto { @IsString() @MinLength(2) @MaxLength(120) title: string; @IsOptional() @IsUUID() departmentId?: string }
export class EmployeeDto {
  @IsString() @MinLength(2) @MaxLength(150) fullName: string; @IsOptional() @IsString() @MaxLength(40) nationalId?: string; @IsOptional() @IsString() @MaxLength(60) bankAccount?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string; @IsOptional() @IsEmail() email?: string; @IsOptional() @Matches(DATE) birthDate?: string; @Matches(DATE) hireDate: string;
  @IsOptional() @IsUUID() branchId?: string; @IsOptional() @IsUUID() departmentId?: string; @IsOptional() @IsUUID() jobPositionId?: string; @IsOptional() @IsUUID() managerId?: string; @IsOptional() @IsUUID() userId?: string;
}
export class EmployeeUpdateDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(150) fullName?: string; @IsOptional() @IsString() @MaxLength(30) phone?: string; @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(40) nationalId?: string; @IsOptional() @IsString() @MaxLength(60) bankAccount?: string; @IsOptional() @Matches(DATE) birthDate?: string;
}
export class HrTaskDto { @IsIn(['onboarding', 'offboarding']) kind: 'onboarding' | 'offboarding'; @IsString() @MinLength(3) @MaxLength(200) title: string }
export class TransferEmployeeDto {
  @IsOptional() @IsUUID() branchId?: string | null; @IsOptional() @IsUUID() departmentId?: string | null; @IsOptional() @IsUUID() jobPositionId?: string | null; @IsOptional() @IsUUID() managerId?: string | null;
  @IsString() @MinLength(5) @MaxLength(500) reason: string;
}
export class TerminateDto { @Matches(DATE) endDate: string; @IsString() @MinLength(5) @MaxLength(500) reason: string }
export class ContractItemDto { @IsString() @Matches(/^[a-z][a-z0-9_]{1,40}$/) code: string; @IsString() @MaxLength(100) label: string; @IsIn(['earning', 'deduction']) kind: 'earning' | 'deduction'; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e12) amount: number }
export class ContractDto {
  @IsIn(['permanent', 'fixed_term', 'internship', 'part_time', 'other']) type: string; @Matches(DATE) startDate: string; @IsOptional() @Matches(DATE) endDate?: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e9) baseSalary: number; @IsOptional() @IsNumber() @Min(1) @Max(80) weeklyHours?: number; @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsOptional() @ValidateNested({ each: true }) @Type(() => ContractItemDto) items?: ContractItemDto[];
}
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export class ShiftTemplateDto { @IsString() @MinLength(2) @MaxLength(60) name: string; @Matches(TIME) startTime: string; @Matches(TIME) endTime: string; @IsOptional() @IsInt() @Min(0) @Max(240) breakMinutes?: number }
export class AssignShiftDto { @IsUUID() templateId: string; @ArrayMaxSize(62) @Matches(DATE, { each: true }) dates: string[] }
export class CorrectionDto { @IsOptional() @IsUUID() employeeId?: string; @IsOptional() @IsUUID() recordId?: string; @Matches(DATE) workDate: string; @IsDateString() clockIn: string; @IsDateString() clockOut: string; @IsString() @MinLength(5) @MaxLength(500) reason: string }
export class LeaveTypeDto { @IsString() @Matches(/^[a-z][a-z0-9_]{1,30}$/) code: string; @IsString() @MinLength(2) @MaxLength(80) name: string; @IsOptional() @IsBoolean() paid?: boolean; @IsOptional() @IsBoolean() tracked?: boolean; @IsOptional() @IsBoolean() requiresDocument?: boolean }
export class GrantLeaveDto { @IsUUID() leaveTypeId: string; @IsNumber({ maxDecimalPlaces: 1 }) @Min(-365) @Max(365) days: number; @IsString() @MinLength(3) @MaxLength(300) reason: string }
export class HolidayDto { @Matches(DATE) day: string; @IsString() @MinLength(2) @MaxLength(100) name: string }
export class LeaveRequestDto { @IsUUID() leaveTypeId: string; @Matches(DATE) startDate: string; @Matches(DATE) endDate: string; @IsOptional() @IsString() @MaxLength(500) reason?: string }
export class LeaveDecisionDto { @IsBoolean() approve: boolean; @IsOptional() @IsString() @MaxLength(500) note?: string; @IsOptional() @IsBoolean() documentVerified?: boolean }
export class VacancyDto { @IsString() @MinLength(3) @MaxLength(150) title: string; @IsOptional() @IsUUID() departmentId?: string; @IsOptional() @IsUUID() branchId?: string; @IsOptional() @IsString() @MaxLength(3000) description?: string; @IsOptional() @IsInt() @Min(1) @Max(100) openings?: number }
export class VacancyStatusDto { @IsIn(['open', 'closed']) status: 'open' | 'closed' }
export class CandidateDto { @IsString() @MinLength(2) @MaxLength(150) fullName: string; @IsOptional() @IsString() @MaxLength(30) phone?: string; @IsOptional() @IsEmail() email?: string; @IsOptional() @IsString() @MaxLength(60) source?: string; @IsOptional() @IsString() @MaxLength(1000) notes?: string }
export class ApplyDto { @IsUUID() candidateId: string }
export class AdvanceDto { @IsIn(['screening', 'interview', 'offer']) stage: 'screening' | 'interview' | 'offer' }
export class InterviewDto { @IsDateString() scheduledAt: string; @IsUUID() interviewerId: string }
export class EvaluationDto { @IsInt() @Min(1) @Max(5) score: number; @IsString() @MinLength(5) @MaxLength(2000) evaluation: string }
export class HireDecisionDto { @IsIn(['hire', 'reject']) decision: 'hire' | 'reject'; @IsString() @MinLength(3) @MaxLength(500) reason: string; @IsOptional() @Matches(DATE) hireDate?: string; @IsOptional() @IsUUID() positionId?: string }

// ---- payroll ----
export class RuleSetDto { @IsString() @MinLength(3) @MaxLength(120) name: string; @Matches(DATE) effectiveFrom: string; @IsOptional() @IsString() @MaxLength(1000) legalNote?: string }
export class BracketDto { @IsOptional() @IsNumber() @Min(0) upTo: number | null; @IsNumber() @Min(0) @Max(100) rate: number }
export class AbatementDto { @IsNumber() @Min(0) @Max(100) pct: number; @IsNumber() @Min(0) min: number; @IsNumber() @Min(0) max: number }
export class SmoothingDto { @IsNumber() @Min(0) from: number; @IsNumber() @Min(0) to: number; @IsNumber() @Min(0) @Max(100) multiplier: number; @IsNumber() @Min(0) minus: number }
export class AdjustDto {
  @IsOptional() @IsNumber() @Min(0.01) roundBaseDownTo?: number; @IsOptional() @IsNumber() @Min(0) exemptUpTo?: number;
  @IsOptional() @ValidateNested() @Type(() => AbatementDto) abatement?: AbatementDto; @IsOptional() @ValidateNested() @Type(() => SmoothingDto) smoothing?: SmoothingDto;
}
export class RuleDto {
  @IsString() @Matches(/^[a-z][a-z0-9_]{1,40}$/) code: string; @IsString() @MinLength(2) @MaxLength(100) label: string;
  @IsIn(['earning', 'deduction', 'employer_cost']) kind: string; @IsIn(['percent', 'fixed', 'brackets']) calc: string;
  @IsOptional() @IsNumber() @Min(0) value?: number; @IsOptional() @ValidateNested({ each: true }) @Type(() => BracketDto) brackets?: BracketDto[];
  @IsOptional() @IsIn(['gross', 'base_salary']) baseFrom?: 'gross' | 'base_salary'; @IsOptional() @IsString({ each: true }) subtract?: string[];
  @IsOptional() @IsNumber() @Min(0) min?: number; @IsOptional() @IsNumber() @Min(0) max?: number; @IsOptional() @IsBoolean() statutory?: boolean; @IsOptional() @IsString() @MaxLength(300) legalReference?: string;
  @IsOptional() @ValidateNested() @Type(() => AdjustDto) adjust?: AdjustDto;
}
export class PayrollAdjustmentDto { @IsUUID() employeeId: string; @Matches(DATE) periodStart: string; @IsIn(['bonus', 'commission', 'deduction', 'reimbursement']) kind: string; @IsString() @MinLength(3) @MaxLength(150) label: string; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1e9) amount: number }
export class AdvanceDto2 { @IsUUID() employeeId: string; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1e9) amount: number; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) installment: number; @IsString() @MinLength(5) @MaxLength(300) reason: string }
export class RunDto { @Matches(DATE) periodStart: string }
export class NoteDto2 { @IsOptional() @IsString() @MaxLength(500) note?: string }
export class PayDto { @IsIn(['bank_transfer', 'cash', 'cheque']) method: string; @IsString() @MinLength(3) @MaxLength(100) reference: string; @Matches(DATE) paidOn: string }

// ---- accounting and treasury ----
export class AccountDto { @IsString() @MinLength(1) @MaxLength(20) code: string; @IsString() @MinLength(2) @MaxLength(150) name: string; @IsIn(['asset', 'liability', 'equity', 'revenue', 'expense']) type: string; @IsOptional() @IsUUID() parentId?: string; @IsOptional() @IsBoolean() allowPosting?: boolean }
export class ActiveDto { @IsBoolean() active: boolean }
export class MappingDto { @IsUUID() accountId: string }
export class EntryLineDto { @IsUUID() accountId: string; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e12) debit?: number; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e12) credit?: number; @IsOptional() @IsString() @MaxLength(200) memo?: string }
export class EntryDto { @Matches(DATE) date: string; @IsString() @MinLength(3) @MaxLength(300) memo: string; @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => EntryLineDto) lines: EntryLineDto[] }
export class ReverseDto { @Matches(DATE) date: string; @IsString() @MinLength(5) @MaxLength(300) reason: string }
export class RegisterDto2 { @IsString() @MinLength(2) @MaxLength(80) name: string; @IsUUID() accountId: string; @IsOptional() @IsUUID() branchId?: string }
export class BankDto { @IsString() @MinLength(2) @MaxLength(80) name: string; @IsUUID() accountId: string; @IsOptional() @IsString() @MaxLength(60) accountNumber?: string }
export class MovementDto { @IsIn(['receipt', 'payment']) kind: 'receipt' | 'payment'; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1e9) amount: number; @IsString() @MinLength(3) @MaxLength(200) reason: string; @IsUUID() counterAccountId: string }
export class CloseSessionDto { @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e10) counted: number }
export class ReviewDto2 { @IsString() @MinLength(5) @MaxLength(300) note: string }
export class HandoverDto { @IsUUID() driverId: string; @IsUUID() registerId: string; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e10) receivedAmount: number }
export class BankTxRow { @Matches(DATE) date: string; @IsNumber({ maxDecimalPlaces: 2 }) @Min(-1e12) @Max(1e12) amount: number; @IsString() @MinLength(1) @MaxLength(200) description: string; @IsOptional() @IsString() @MaxLength(100) reference?: string }
export class BankImportDto { @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => BankTxRow) rows: BankTxRow[] }
export class MatchDto { @IsUUID() lineId: string }
export class RefundPayDto { @IsIn(['company', 'merchant']) borneBy: 'company' | 'merchant'; @IsIn(['cash', 'bank']) method: 'cash' | 'bank'; @IsUUID() sourceAccountId: string; @IsOptional() @IsString() @MaxLength(100) reference?: string }

export class CommissionDto { @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) rate: number; @IsString() @MinLength(3) @MaxLength(300) reason: string }

// ---- settlements ----
export class SettlementDto { @IsUUID() partyId: string; @Matches(DATE) upTo: string }
export class MerchantAdjustmentDto { @IsUUID() merchantId: string; @IsIn(['credit', 'debit', 'fee']) kind: 'credit' | 'debit' | 'fee'; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1e9) amount: number; @IsString() @MinLength(5) @MaxLength(300) reason: string; @IsUUID() counterAccountId: string }
export class DriverAdjustmentDto { @IsUUID() driverId: string; @IsIn(['bonus', 'deduction']) kind: 'bonus' | 'deduction'; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1e9) amount: number; @IsString() @MinLength(5) @MaxLength(300) reason: string; @IsOptional() @IsString() @MaxLength(200) authorizationRef?: string }
export class SettlementPayDto { @IsIn(['cash', 'bank']) method: 'cash' | 'bank'; @IsUUID() sourceAccountId: string; @IsString() @MinLength(3) @MaxLength(100) reference: string }

// ---- procurement (Phase 6c) ----
export class SupplierDto { @IsString() @MinLength(2) @MaxLength(200) name: string; @IsOptional() @IsString() @MaxLength(60) taxId?: string; @IsOptional() @IsString() @MaxLength(60) registrationNo?: string; @IsOptional() @IsString() @MaxLength(150) contactName?: string; @IsOptional() @IsString() @MaxLength(40) phone?: string; @IsOptional() @IsEmail() email?: string; @IsOptional() @IsString() @MaxLength(300) address?: string; @IsOptional() @IsString() @MaxLength(60) bankAccount?: string }
export class SupplierDecisionDto { @IsIn(['approved', 'suspended', 'rejected']) decision: 'approved' | 'suspended' | 'rejected'; @IsOptional() @IsString() @MaxLength(500) reason?: string }
export class SupplierDocumentDto { @IsIn(['registration', 'tax', 'insurance', 'contract', 'other']) kind: string; @IsOptional() @IsString() @MaxLength(200) reference?: string; @IsOptional() @Matches(DATE) expiresOn?: string }
export class PrLineDto { @IsOptional() @IsUUID() itemId?: string; @IsOptional() @IsUUID() expenseAccountId?: string; @IsString() @MinLength(2) @MaxLength(300) description: string; @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(1e9) qty: number; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e9) estUnitPrice: number }
export class PurchaseRequestDto { @IsOptional() @IsUUID() departmentId?: string; @IsOptional() @IsUUID() branchId?: string; @IsString() @MinLength(5) @MaxLength(500) justification: string; @IsOptional() @Matches(DATE) neededBy?: string; @ValidateNested({ each: true }) @Type(() => PrLineDto) lines: PrLineDto[] }
export class PoLineDto { @IsUUID() prLineId: string; @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(1e9) qty: number; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e9) unitPrice: number }
export class PurchaseOrderDto { @IsUUID() prId: string; @IsUUID() supplierId: string; @IsOptional() @Matches(DATE) expectedDate?: string; @IsOptional() @IsString() @MaxLength(500) notes?: string; @ValidateNested({ each: true }) @Type(() => PoLineDto) lines: PoLineDto[] }
export class ReceiptLineDto { @IsUUID() poLineId: string; @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(1e9) qtyAccepted: number; @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(1e9) qtyRejected?: number; @IsOptional() @IsString() @MaxLength(60) batchNo?: string; @IsOptional() @Matches(DATE) expiresOn?: string; @IsOptional() @IsUUID() locationId?: string }
export class GoodsReceiptDto { @IsUUID() poId: string; @IsUUID() warehouseId: string; @IsOptional() @IsString() @MaxLength(500) note?: string; @ValidateNested({ each: true }) @Type(() => ReceiptLineDto) lines: ReceiptLineDto[] }
export class InvoiceLineDto { @IsUUID() poLineId: string; @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(1e9) qty: number; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e9) unitPrice: number }
export class SupplierInvoiceDto { @IsUUID() poId: string; @IsString() @MinLength(1) @MaxLength(80) invoiceNo: string; @Matches(DATE) invoiceDate: string; @IsOptional() @Matches(DATE) dueDate?: string; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e9) tax?: number; @IsOptional() @IsBoolean() confirmNotDuplicate?: boolean; @ValidateNested({ each: true }) @Type(() => InvoiceLineDto) lines: InvoiceLineDto[] }

// ---- contracts and assets (Phase 7a) ----
export class LegalContractDto { @IsString() @MinLength(3) @MaxLength(200) title: string; @IsIn(['supplier', 'merchant', 'lease', 'service', 'partnership', 'other']) kind: string; @IsString() @MinLength(2) @MaxLength(200) counterparty: string; @IsOptional() @IsUUID() supplierId?: string; @IsOptional() @IsUUID() merchantId?: string; @IsOptional() @IsUUID() ownerId?: string; @IsOptional() @IsUUID() departmentId?: string; @Matches(DATE) startDate: string; @IsOptional() @Matches(DATE) endDate?: string; @IsOptional() @IsInt() @Min(0) @Max(730) renewalNoticeDays?: number; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e12) value?: number; @IsOptional() @IsBoolean() confidential?: boolean; @IsString() @MinLength(5) @MaxLength(2000) summary: string; @IsOptional() @IsString() @MaxLength(300) documentRef?: string }
export class LegalContractAmendmentDto { @IsOptional() @Matches(DATE) newEndDate?: string; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e12) newValue?: number; @IsString() @MinLength(5) @MaxLength(2000) summary: string; @IsOptional() @IsString() @MaxLength(300) documentRef?: string }
export class AssetCategoryDto { @IsString() @Matches(/^[A-Za-z0-9_-]{2,30}$/) code: string; @IsString() @MinLength(2) @MaxLength(120) name: string }
export class AssetDto { @IsString() @MinLength(2) @MaxLength(200) name: string; @IsUUID() categoryId: string; @IsOptional() @IsString() @MaxLength(100) serialNo?: string; @Matches(DATE) acquisitionDate: string; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e12) acquisitionCost: number; @IsOptional() @IsUUID() supplierId?: string; @IsOptional() @IsUUID() poId?: string; @IsOptional() @IsUUID() branchId?: string }
export class AssetAssignDto { @IsUUID() employeeId: string; @IsString() @MinLength(2) @MaxLength(300) conditionOut: string }
export class AssetReturnDto { @IsString() @MinLength(2) @MaxLength(300) conditionIn: string }
export class AssetMaintenanceOpenDto { @IsIn(['preventive', 'repair']) kind: 'preventive' | 'repair'; @IsString() @MinLength(3) @MaxLength(500) description: string }
export class AssetMaintenanceCloseDto { @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e12) cost?: number; @IsOptional() @Matches(DATE) nextDueOn?: string }
export class AssetDisposalDto { @IsIn(['sold', 'scrapped', 'lost', 'donated']) kind: 'sold' | 'scrapped' | 'lost' | 'donated'; @IsString() @MinLength(5) @MaxLength(500) reason: string; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e12) proceeds?: number }

// ---- compliance (Phase 7b) ----
const COMPLIANCE_CATEGORIES = ['tax', 'social_security', 'commercial_registry', 'labour', 'data_protection', 'transport', 'health_safety', 'consumer', 'ecommerce', 'other'];
const COMPLIANCE_FREQ = ['once', 'monthly', 'quarterly', 'yearly', 'on_event', 'custom'];
export class ComplianceDto { @IsString() @MinLength(3) @MaxLength(250) title: string; @IsOptional() @IsString() @MaxLength(200) authority?: string; @IsIn(COMPLIANCE_CATEGORIES) category: string; @IsOptional() @IsString() @MaxLength(2000) description?: string; @IsIn(COMPLIANCE_FREQ) frequency: string; @IsOptional() @IsUUID() ownerId?: string; @IsOptional() @IsUUID() departmentId?: string; @IsOptional() @Matches(DATE) nextDueOn?: string; @IsOptional() @IsString() @MaxLength(500) sourceRef?: string }
export class CompliancePatchDto { @IsOptional() @IsString() @MinLength(3) @MaxLength(250) title?: string; @IsOptional() @IsString() @MaxLength(200) authority?: string; @IsOptional() @IsIn(COMPLIANCE_CATEGORIES) category?: string; @IsOptional() @IsString() @MaxLength(2000) description?: string; @IsOptional() @IsIn(COMPLIANCE_FREQ) frequency?: string; @IsOptional() @IsUUID() ownerId?: string; @IsOptional() @IsUUID() departmentId?: string; @IsOptional() @Matches(DATE) nextDueOn?: string; @IsOptional() @IsString() @MaxLength(500) sourceRef?: string }
export class ComplianceImportDto { @IsString({ each: true }) @MaxLength(60, { each: true }) keys: string[]; @IsOptional() @IsUUID() ownerId?: string }
export class ComplianceVerifyDto { @IsOptional() @IsString() @MinLength(3) @MaxLength(500) sourceRef?: string; @IsString() @MinLength(5) @MaxLength(1000) note: string }
export class ComplianceCycleDto { @Matches(DATE) filedOn: string; @IsString() @MinLength(2) @MaxLength(200) reference: string; @IsOptional() @IsString() @MaxLength(500) note?: string; @IsOptional() @Matches(DATE) nextDueOn?: string }

// ---- governance, risk, internal audit (Phase 7b-2) ----
export class PolicyDto { @IsString() @MinLength(3) @MaxLength(200) title: string; @IsIn(['conduct', 'security', 'finance', 'hr', 'operations', 'safety', 'privacy', 'other']) category: string; @IsOptional() @IsUUID() ownerId?: string; @IsOptional() @IsBoolean() mandatory?: boolean; @IsString() @MinLength(3) @MaxLength(500) summary: string; @IsString() @MinLength(20) @MaxLength(60000) body: string }
export class PolicyVersionDto { @IsString() @MinLength(3) @MaxLength(500) summary: string; @IsString() @MinLength(20) @MaxLength(60000) body: string }
export class PolicyAudienceDto { @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) departmentIds: string[]; @IsString() @MinLength(5) @MaxLength(300) reason: string }
export class PolicyDraftPatchDto { @IsOptional() @IsString() @MinLength(3) @MaxLength(500) summary?: string; @IsOptional() @IsString() @MinLength(20) @MaxLength(60000) body?: string }
export class RiskDto { @IsString() @MinLength(3) @MaxLength(200) title: string; @IsOptional() @IsString() @MaxLength(2000) description?: string; @IsIn(['operational', 'financial', 'legal', 'security', 'reputation', 'safety', 'strategic', 'other']) category: string; @IsOptional() @IsUUID() ownerId?: string; @IsInt() @Min(1) @Max(5) likelihood: number; @IsInt() @Min(1) @Max(5) impact: number }
export class RiskReassessDto { @IsInt() @Min(1) @Max(5) likelihood: number; @IsInt() @Min(1) @Max(5) impact: number; @IsString() @MinLength(5) @MaxLength(1000) note: string }
export class RiskTreatmentDto { @IsString() @MinLength(5) @MaxLength(500) action: string; @IsUUID() ownerId: string; @Matches(DATE) dueOn: string }
export class WorkNoteDto { @IsString() @MinLength(3) @MaxLength(1000) note: string }
export class EngagementDto { @IsString() @MinLength(3) @MaxLength(200) title: string; @IsString() @MinLength(5) @MaxLength(2000) scope: string; @IsOptional() @IsUUID() leadId?: string; @Matches(DATE) plannedStart: string; @Matches(DATE) plannedEnd: string }
export class FindingDto { @IsString() @MinLength(3) @MaxLength(200) title: string; @IsString() @MinLength(10) @MaxLength(4000) description: string; @IsIn(['low', 'medium', 'high', 'critical']) severity: string; @IsUUID() auditeeId: string }
export class IaActionDto { @IsString() @MinLength(5) @MaxLength(500) action: string; @IsUUID() ownerId: string; @Matches(DATE) dueOn: string }
export class VerifyActionDto { @IsBoolean() accept: boolean; @IsString() @MinLength(3) @MaxLength(1000) note: string }
export class ResponseDto { @IsString() @MinLength(5) @MaxLength(2000) response: string }

// ---- IT service management (Phase 7c) ----
const PRIORITY = ['critical', 'high', 'medium', 'low'];
export class ItTicketDto { @IsIn(['incident', 'request']) kind: string; @IsString() @MinLength(5) @MaxLength(200) title: string; @IsString() @MinLength(10) @MaxLength(4000) description: string; @IsIn(['access', 'hardware', 'software', 'network', 'security', 'other']) category: string; @IsOptional() @IsIn(PRIORITY) priority?: string; @IsOptional() @IsUUID() assetId?: string }
export class ItAssignDto { @IsUUID() assigneeId: string }
export class ItCommentDto { @IsString() @MinLength(2) @MaxLength(4000) body: string; @IsOptional() @IsBoolean() internal?: boolean }
export class ItQuestionDto { @IsString() @MinLength(5) @MaxLength(2000) question: string }
export class ItPriorityDto { @IsIn(PRIORITY) priority: string; @IsString() @MinLength(5) @MaxLength(500) reason: string }
export class ItResolveDto { @IsString() @MinLength(10) @MaxLength(4000) resolution: string }
export class ItLinkDto { @IsUUID() changeId: string }
export class ItTargetDto { @IsIn(PRIORITY) priority: string; @IsInt() @Min(1) @Max(525600) responseMinutes: number; @IsInt() @Min(1) @Max(525600) resolveMinutes: number }
export class ItChangeDto { @IsString() @MinLength(5) @MaxLength(200) title: string; @IsString() @MinLength(10) @MaxLength(4000) description: string; @IsIn(['standard', 'normal', 'emergency']) kind: string; @IsIn(['low', 'medium', 'high']) riskLevel: string; @IsString() @MinLength(10) @MaxLength(4000) plan: string; @IsString() @MinLength(10) @MaxLength(4000) rollbackPlan: string; @IsDateString() windowStart: string; @IsDateString() windowEnd: string }
export class ItChangeFinishDto { @IsBoolean() success: boolean; @IsString() @MinLength(5) @MaxLength(2000) note: string }

// ---- scheduler (Phase 8a) ----
export class JobConfigDto { @IsOptional() @IsBoolean() enabled?: boolean; @IsOptional() @IsInt() @Min(5) @Max(10080) intervalMinutes?: number; @IsOptional() @Matches(/^([01][0-9]|2[0-3]):[0-5][0-9]$/) dailyAt?: string }

// ---- promotions and loyalty (Phase 8b) ----
export class PromotionDto { @IsString() @Matches(/^[A-Za-z0-9_-]{3,30}$/) code: string; @IsString() @MinLength(3) @MaxLength(200) title: string; @IsIn(['percent', 'fixed']) kind: 'percent' | 'fixed'; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1e7) value: number; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1e7) maxDiscount?: number; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e9) minSubtotal?: number; @IsDateString() startsAt: string; @IsDateString() endsAt: string; @IsOptional() @IsInt() @Min(1) @Max(1e7) maxUses?: number; @IsOptional() @IsInt() @Min(1) @Max(1000) perCustomerLimit?: number; @IsOptional() @IsUUID() merchantId?: string }
export class CouponCheckDto { @IsString() @MinLength(3) @MaxLength(40) code: string }
export class RedeemPointsDto { @IsInt() @Min(1) @Max(1e7) points: number }
export class AdjustPointsDto { @IsUUID() customerId: string; @IsInt() @Min(-1e7) @Max(1e7) points: number; @IsString() @MinLength(5) @MaxLength(300) note: string }

// ---- dashboards (Phase 8c) ----
export class PeriodQuery { @IsOptional() @Matches(DATE) from?: string; @IsOptional() @Matches(DATE) to?: string }

// ---- management assistant (Phase 8d) ----
export class PushKeysDto { @IsString() @MaxLength(200) p256dh: string; @IsString() @MaxLength(100) auth: string }
export class PushSubscriptionDto { @IsString() @MaxLength(1000) endpoint: string; @ValidateNested() @Type(() => PushKeysDto) keys: PushKeysDto }
export class PushEndpointDto { @IsString() @MaxLength(1000) endpoint: string }
export class InsightAskDto { @IsString() @MinLength(3) @MaxLength(300) question: string }
export class AskDto { @IsString() @MinLength(3) @MaxLength(300) question: string; @IsOptional() @Matches(DATE) from?: string; @IsOptional() @Matches(DATE) to?: string }

// ---- hardening (Phase 9) ----
export class ChangePasswordDto { @IsString() @MinLength(1) @MaxLength(200) currentPassword: string; @IsString() @MinLength(8) @MaxLength(200) newPassword: string }

export class CountryPackApplyDto { @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) items: string[]; @IsOptional() @IsInt() @Min(2020) @Max(2100) year?: number; @IsString() @MinLength(5) @MaxLength(300) reason: string }
export class ItProblemDto { @IsString() @MinLength(5) @MaxLength(200) title: string; @IsString() @MinLength(10) @MaxLength(4000) description: string; @IsIn(['critical', 'high', 'medium', 'low']) priority: string; @IsOptional() @IsUUID() ownerId?: string; @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) ticketIds?: string[] }
export class ItProblemLinkDto { @IsUUID() ticketId: string }
export class ItWorkaroundDto { @IsString() @MinLength(10) @MaxLength(4000) workaround: string }
export class ItRootCauseDto { @IsString() @MinLength(10) @MaxLength(4000) rootCause: string; @IsOptional() @IsUUID() changeId?: string }
export class ClauseDto { @Matches(/^[a-z][a-z0-9_]{1,40}$/) code: string; @IsString() @MinLength(3) @MaxLength(150) title: string; @IsIn(['payment', 'liability', 'confidentiality', 'termination', 'data_protection', 'dispute', 'delivery', 'other']) category: string; @IsIn(['dz', 'ar', 'fr', 'en']) language: string; @IsString() @MinLength(20) @MaxLength(20000) body: string }
export class ClauseBodyDto { @IsString() @MinLength(20) @MaxLength(20000) body: string }
export class ClauseActiveDto { @IsBoolean() active: boolean }
export class ContractClauseDto { @IsUUID() clauseId: string }

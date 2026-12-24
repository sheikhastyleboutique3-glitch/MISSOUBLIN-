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

// ---- logistics ----
export class RegisterDriverDto {
  @IsString() @MinLength(2) @MaxLength(120) fullName: string; @IsString() @MaxLength(30) phone: string; @IsOptional() @IsEmail() email?: string;
  @IsString() @MaxLength(200) password: string; @IsIn(['bicycle', 'motorcycle', 'car', 'van']) vehicleType: string;
}
export class DriverDecisionDto {
  @IsIn(['approved', 'rejected', 'suspended']) status: 'approved' | 'rejected' | 'suspended'; @IsString() @MinLength(3) @MaxLength(500) reason: string;
  @IsOptional() @IsUUID() zoneId?: string; @IsOptional() @IsInt() @Min(1) @Max(20) maxActive?: number;
}
export class ZoneDto { @IsString() @MinLength(2) @MaxLength(80) name: string; @IsString({ each: true }) @MaxLength(80, { each: true }) wilayas: string[] }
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
export class CountLinesDto { @ValidateNested({ each: true }) @Type(() => CountLine) lines: CountLine[] }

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

import { DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Db, DB } from './db/db';
import { AuthGuard } from './common/auth.guard';
import { ApiController } from './api.controller';
import { AuditService } from './modules/audit/audit.service';
import { AuthzService } from './modules/identity/authz.service';
import { AuthService } from './modules/identity/auth.service';
import { UsersService } from './modules/identity/users.service';
import { RolesService } from './modules/identity/roles.service';
import { OrgService } from './modules/org/org.service';
import { MfaService } from './modules/identity/mfa.service';
import { PasswordResetService } from './modules/identity/password-reset.service';
import { SettingsService } from './modules/settings/settings.service';
import { ItProblemsService } from './modules/corporate/it-problems.service';
import { ClausesService } from './modules/corporate/clauses.service';
import { CountryPackService } from './modules/settings/country-pack.service';
import { Cipher } from './common/crypto';
import { DiskFileStore, FILE_STORE, FileStore } from './modules/files/file-store';
import { FilesService } from './modules/files/files.service';
import { FilesController } from './files.controllers';
import { DEFAULT_RATES, RATE_STORE, RateConfig, RateLimitGuard, rateStoreFromEnv } from './common/rate-limit';
import { I18nExceptionFilter } from './common/i18n.filter';
import { CustomersService } from './modules/customers/customers.service';
import { MerchantsService } from './modules/merchants/merchants.service';
import { CatalogService } from './modules/catalog/catalog.service';
import { CartService } from './modules/orders/cart.service';
import { OrdersService } from './modules/orders/orders.service';
import { SMS, SmsPort, UnconfiguredSms } from './modules/messaging/sms.port';
import { ShopController, MerchantPortalController, AdminCommerceController } from './commerce.controllers';
import { OrderStatusService } from './modules/orders/order-status.service';
import { DriversService } from './modules/logistics/drivers.service';
import { DispatchService } from './modules/logistics/dispatch.service';
import { DeliveryService } from './modules/logistics/delivery.service';
import { TrackingService } from './modules/logistics/tracking.service';
import { FleetService } from './modules/logistics/fleet.service';
import { DriverController, TrackingController, AdminLogisticsController } from './logistics.controllers';
import { StockEngine } from './modules/inventory/stock.engine';
import { InventoryService } from './modules/inventory/inventory.service';
import { AdjustmentsService } from './modules/inventory/adjustments.service';
import { InventoryController } from './inventory.controller';
import { NotificationsService } from './modules/notifications/notifications.service';
import { TicketsService } from './modules/support/tickets.service';
import { CrmService } from './modules/crm/crm.service';
import { ShopSupportController, MerchantSupportController, DriverSupportController, AdminSupportController, AdminCrmController, NotificationsController } from './support.controllers';
import { KbService } from './modules/support/kb.service';
import { ChatService } from './modules/support/chat.service';
import { CallsService } from './modules/support/calls.service';
import { ASSISTANT, RuleBasedAssistant, AssistantPort } from './modules/assistant/assistant.port';
import { ShopChatController, MerchantChatController, DriverChatController, HelpController, AdminChatController, AdminKbCallsController } from './chat.controllers';
import { HrAccess } from './modules/hr/hr-access';
import { EmployeesService } from './modules/hr/employees.service';
import { ContractsService } from './modules/hr/contracts.service';
import { AttendanceService } from './modules/hr/attendance.service';
import { LeaveService } from './modules/hr/leave.service';
import { RecruitmentService } from './modules/hr/recruitment.service';
import { AdminHrController, SelfHrController } from './hr.controllers';
import { PayrollSetupService } from './modules/payroll/payroll-setup.service';
import { PayrollRunsService } from './modules/payroll/payroll-runs.service';
import { AdminPayrollController, SelfPayslipController } from './payroll.controllers';
import { JournalService } from './modules/accounting/journal.service';
import { AccountingService } from './modules/accounting/accounting.service';
import { FinanceOutboxService } from './modules/accounting/finance-outbox.service';
import { TreasuryService } from './modules/accounting/treasury.service';
import { RefundPayoutService } from './modules/accounting/refund-payout.service';
import { AdminFinanceController } from './finance.controllers';
import { MerchantSettlementsService } from './modules/settlements/merchant-settlements.service';
import { DriverSettlementsService } from './modules/settlements/driver-settlements.service';
import { SuppliersService } from './modules/procurement/suppliers.service';
import { PurchasingService } from './modules/procurement/purchasing.service';
import { ReceivingService } from './modules/procurement/receiving.service';
import { SupplierInvoicesService } from './modules/procurement/supplier-invoices.service';
import { ProcurementReportsService } from './modules/procurement/procurement-reports.service';
import { AdminProcurementController } from './procurement.controllers';
import { LegalContractsService } from './modules/corporate/contracts.service';
import { AssetsService } from './modules/corporate/assets.service';
import { ComplianceService } from './modules/corporate/compliance.service';
import { PoliciesService } from './modules/corporate/policies.service';
import { RisksService } from './modules/corporate/risks.service';
import { InternalAuditService } from './modules/corporate/internal-audit.service';
import { PromotionsService } from './modules/promotions/promotions.service';
import { AdminPromotionsController, ShopPromotionsController } from './promotions.controllers';
import { BiService } from './modules/bi/bi.service';
import { ManagementAssistantService } from './modules/bi/management-assistant.service';
import { AdminBiController } from './bi.controllers';
import { PushController } from './push.controllers';
import { MetricsController } from './metrics.controller';
import { PUSH_CONFIG, PushConfig, PushService } from './modules/notifications/push.service';
import { useControllersForOpenApi } from './openapi-doc';
import { AdminInsightsController, MerchantInsightsController } from './insights.controllers';
import { InsightsService } from './modules/insights/insights.service';
import { InsightsAskService } from './modules/insights/insights-ask.service';
import { LanguageModel, LLM, NoLanguageModel } from './modules/insights/llm.port';
import { JobsService } from './modules/workflow/jobs.service';
import { RemindersService } from './modules/workflow/reminders.service';
import { AdminWorkflowController } from './workflow.controllers';
import { ItTicketsService } from './modules/corporate/it-tickets.service';
import { ItChangesService } from './modules/corporate/it-changes.service';
import { AdminContractsController, AdminClausesController, AdminAssetsController, AdminComplianceController, AdminGovernanceController, AdminRisksController, AdminInternalAuditController, AdminItController } from './corporate.controllers';
import { AdminSettlementsController, MerchantSettlementsController, DriverEarningsController } from './settlements.controllers';
import { ApprovalsService } from './modules/approvals/approvals.service';

/** Every HTTP controller. Also used to generate the OpenAPI description (src/openapi.ts). */
export const CONTROLLERS = [MetricsController, PushController, AdminInsightsController, MerchantInsightsController, FilesController, ApiController, ShopController, MerchantPortalController, AdminCommerceController, DriverController, TrackingController, AdminLogisticsController, InventoryController, ShopSupportController, MerchantSupportController, DriverSupportController, AdminSupportController, AdminCrmController, NotificationsController, ShopChatController, MerchantChatController, DriverChatController, HelpController, AdminChatController, AdminKbCallsController, AdminHrController, SelfHrController, AdminPayrollController, SelfPayslipController, AdminFinanceController, AdminSettlementsController, MerchantSettlementsController, DriverEarningsController, AdminProcurementController, AdminContractsController, AdminClausesController, AdminAssetsController, AdminComplianceController, AdminGovernanceController, AdminRisksController, AdminInternalAuditController, AdminItController, AdminWorkflowController, AdminPromotionsController, ShopPromotionsController, AdminBiController];

@Module({})
export class AppModule {
  static register(db: Db, jwtSecret: string, encKey: string, rates: RateConfig = DEFAULT_RATES, sms: SmsPort = new UnconfiguredSms(), assistant: AssistantPort = new RuleBasedAssistant(), files: FileStore = new DiskFileStore(process.env.FILES_DIR ?? './data/files'), llm: LanguageModel = new NoLanguageModel(), push: PushConfig | null = null): DynamicModule {
    useControllersForOpenApi(CONTROLLERS);
    return {
      module: AppModule,
      controllers: CONTROLLERS,
      providers: [
        { provide: DB, useValue: db },
        { provide: LLM, useValue: llm },
        { provide: PUSH_CONFIG, useValue: push },
        { provide: 'JWT_SECRET', useValue: jwtSecret },
        { provide: SMS, useValue: sms },
        { provide: ASSISTANT, useValue: assistant },
        { provide: 'CIPHER', useValue: new Cipher(encKey) },
        { provide: FILE_STORE, useValue: files }, FilesService,
        { provide: 'RATE_CONFIG', useValue: rates },
        { provide: RATE_STORE, useValue: rateStoreFromEnv(process.env, db) },
        { provide: APP_GUARD, useClass: RateLimitGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_FILTER, useClass: I18nExceptionFilter },
        AuditService, AuthzService, AuthService, UsersService, RolesService, OrgService, ApprovalsService, MfaService, PasswordResetService, SettingsService, CountryPackService,
        NotificationsService, TicketsService, CrmService, KbService, ChatService, CallsService, MerchantSettlementsService, DriverSettlementsService, SuppliersService, LegalContractsService, AssetsService, ComplianceService, PoliciesService, RisksService, InternalAuditService, ItTicketsService, ItChangesService, ItProblemsService, ClausesService, JobsService, RemindersService, InsightsService, InsightsAskService, PushService, PromotionsService, BiService, ManagementAssistantService, PurchasingService, ReceivingService, SupplierInvoicesService, ProcurementReportsService, JournalService, AccountingService, FinanceOutboxService, TreasuryService, RefundPayoutService, PayrollSetupService, PayrollRunsService, HrAccess, EmployeesService, ContractsService, AttendanceService, LeaveService, RecruitmentService, StockEngine, InventoryService, AdjustmentsService,
        OrderStatusService, DriversService, DispatchService, DeliveryService, TrackingService, FleetService,
        CustomersService, MerchantsService, CatalogService, CartService, OrdersService,
      ],
    };
  }
}

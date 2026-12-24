import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, Public, UserTypes } from './common/auth.guard';
import { RateLimit } from './common/rate-limit';
import { AuthUser } from './modules/identity/auth.service';
import { CustomersService } from './modules/customers/customers.service';
import { MerchantsService } from './modules/merchants/merchants.service';
import { CatalogService } from './modules/catalog/catalog.service';
import { CartService } from './modules/orders/cart.service';
import { OrdersService } from './modules/orders/orders.service';
import * as D from './api.dto';

const num = (v?: string) => (v === undefined || v === '' ? undefined : Number(v));

/** Public sign-up endpoints and customer-only endpoints. */
@Controller('v1/shop')
export class ShopController {
  constructor(private customers: CustomersService, private catalog: CatalogService, private cart: CartService, private orders: OrdersService) {}

  @Public() @RateLimit('auth') @Post('register') register(@Body() b: D.RegisterCustomerDto) { return this.customers.register(b); }
  @Public() @RateLimit('auth') @Post('phone/resend') @HttpCode(200) resend(@Body() b: D.PhoneDto) { return this.customers.resendOtp(b.phone); }
  @Public() @RateLimit('auth') @Post('phone/verify') @HttpCode(200) verify(@Body() b: D.VerifyPhoneDto) { return this.customers.verifyPhone(b.phone, b.code); }

  @UserTypes('customer') @Get('me') me(@CurrentUser() u: AuthUser) { return this.customers.profile(u); }
  @UserTypes('customer') @Get('addresses') addresses(@CurrentUser() u: AuthUser) { return this.customers.listAddresses(u); }
  @UserTypes('customer') @Post('addresses') addAddress(@CurrentUser() u: AuthUser, @Body() b: D.AddressDto) { return this.customers.addAddress(u, b); }
  @UserTypes('customer') @Delete('addresses/:id') @HttpCode(204) delAddress(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.customers.deleteAddress(u, id); }

  @UserTypes('customer') @Get('categories') categories(@CurrentUser() u: AuthUser) { return this.catalog.listCategories(u.companyId); }
  @UserTypes('customer') @Get('merchants')
  merchants(@CurrentUser() u: AuthUser, @Query('q') q?: string, @Query('category') category?: string, @Query('wilaya') wilaya?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.catalog.searchMerchants(u.companyId, { q, categoryCode: category, wilaya, limit: num(limit), offset: num(offset) });
  }
  @UserTypes('customer') @Get('merchants/:id/products')
  products(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('q') q?: string, @Query('minPrice') min?: string, @Query('maxPrice') max?: string,
    @Query('inStock') inStock?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.catalog.searchProducts(u.companyId, id, { q, minPrice: num(min), maxPrice: num(max), inStock: inStock === 'true', limit: num(limit), offset: num(offset) });
  }

  @UserTypes('customer') @Get('cart') getCart(@CurrentUser() u: AuthUser) { return this.cart.get(u); }
  @UserTypes('customer') @Put('cart/items') setItem(@CurrentUser() u: AuthUser, @Body() b: D.CartItemDto) { return this.cart.setItem(u, b); }
  @UserTypes('customer') @Delete('cart') @HttpCode(204) clearCart(@CurrentUser() u: AuthUser) { return this.cart.clear(u); }

  @UserTypes('customer') @Post('orders')
  checkout(@CurrentUser() u: AuthUser, @Headers('idempotency-key') key: string, @Body() b: D.CheckoutDto) { return this.orders.checkout(u, key, b); }
  @UserTypes('customer') @Get('orders') myOrders(@CurrentUser() u: AuthUser) { return this.orders.listForCustomer(u); }
  @UserTypes('customer') @Get('orders/:id') myOrder(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.orders.getForCustomer(u, id); }
  @UserTypes('customer') @Post('orders/:id/review') @HttpCode(201)
  review(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReviewDto) { return this.orders.review(u, id, b.rating, b.comment); }
  @UserTypes('customer') @Post('orders/:id/transition') @HttpCode(200)
  myTransition(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.TransitionDto) { return this.orders.transition(u, id, b.to, b.reason); }
}

@Controller('v1/merchant')
export class MerchantPortalController {
  constructor(private merchants: MerchantsService, private catalog: CatalogService, private orders: OrdersService) {}

  @Public() @RateLimit('auth') @Post('register') register(@Body() b: D.RegisterMerchantDto) { return this.merchants.register(b); }

  @UserTypes('merchant') @Get('me') me(@CurrentUser() u: AuthUser) { return this.merchants.mine(u); }
  @UserTypes('merchant') @Get('branches') branches(@CurrentUser() u: AuthUser) { return this.merchants.listBranches(u); }
  @UserTypes('merchant') @Post('branches') addBranch(@CurrentUser() u: AuthUser, @Body() b: D.BranchDto) { return this.merchants.addBranch(u, b); }
  @UserTypes('merchant') @Patch('branches/:id/accepting')
  accepting(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.AcceptingDto) { return this.merchants.setAccepting(u, id, b.accepting); }

  @UserTypes('merchant') @Get('products') products(@CurrentUser() u: AuthUser) { return this.catalog.listOwnProducts(u); }
  @UserTypes('merchant') @Post('products') addProduct(@CurrentUser() u: AuthUser, @Body() b: D.ProductDto) { return this.catalog.createProduct(u, b); }
  @UserTypes('merchant') @Patch('products/:id')
  updateProduct(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ProductUpdateDto) { return this.catalog.updateProduct(u, id, b); }
  @UserTypes('merchant') @Post('products/:id/variants')
  addVariant(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.VariantDto) { return this.catalog.addVariant(u, id, b); }

  @UserTypes('merchant') @Get('orders') list(@CurrentUser() u: AuthUser, @Query('status') status?: string) { return this.orders.listForMerchant(u, status); }
  @UserTypes('merchant') @Get('orders/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.orders.getForMerchant(u, id); }
  @UserTypes('merchant') @Post('orders/:id/transition') @HttpCode(200)
  transition(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.TransitionDto) { return this.orders.transition(u, id, b.to, b.reason); }
}

@Controller('v1/admin')
@UserTypes('staff')
export class AdminCommerceController {
  constructor(private merchants: MerchantsService, private catalog: CatalogService, private orders: OrdersService) {}

  @Post('categories') category(@CurrentUser() u: AuthUser, @Body() b: D.CategoryDto) { return this.catalog.createCategory(u, b); }
  @Get('merchants') listMerchants(@CurrentUser() u: AuthUser, @Query('status') status?: string) { return this.merchants.listForStaff(u, status); }
  @Post('merchants/:id/decision') @HttpCode(200)
  decide(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.MerchantDecisionDto) { return this.merchants.decide(u, id, b.status, b.reason, b.commissionRate); }
  @Patch('merchants/:id/commission') commission(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.CommissionDto) { return this.merchants.setCommission(u, id, b.rate, b.reason); }
  @Get('orders') orderList(@CurrentUser() u: AuthUser, @Query('status') status?: string) { return this.orders.listForStaff(u, status); }
  @Get('orders/:id') order(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.orders.getForStaff(u, id); }
  @Post('orders/:id/transition') @HttpCode(200)
  transition(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.TransitionDto) { return this.orders.transition(u, id, b.to, b.reason); }
}

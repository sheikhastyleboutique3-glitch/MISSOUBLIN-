import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Patch, Query } from '@nestjs/common';
import { CurrentUser, Public, UserTypes } from './common/auth.guard';
import { RateLimit } from './common/rate-limit';
import { AuthUser } from './modules/identity/auth.service';
import { DriversService } from './modules/logistics/drivers.service';
import { DispatchService } from './modules/logistics/dispatch.service';
import { DeliveryService } from './modules/logistics/delivery.service';
import { TrackingService } from './modules/logistics/tracking.service';
import { FleetService } from './modules/logistics/fleet.service';
import * as D from './api.dto';

@Controller('v1/driver')
export class DriverController {
  constructor(private drivers: DriversService, private delivery: DeliveryService) {}
  @Public() @RateLimit('auth') @Post('register') register(@Body() b: D.RegisterDriverDto) { return this.drivers.register(b); }
  @UserTypes('driver') @Get('me') me(@CurrentUser() u: AuthUser) { return this.drivers.me(u); }
  @UserTypes('driver') @Patch('availability') availability(@CurrentUser() u: AuthUser, @Body() b: D.AvailabilityDto) { return this.drivers.setAvailability(u, b.availability); }
  @UserTypes('driver') @Put('location') @HttpCode(204) async location(@CurrentUser() u: AuthUser, @Body() b: D.LocationDto) { await this.drivers.setLocation(u, b.lat, b.lng); }
  @UserTypes('driver') @Get('assignments') list(@CurrentUser() u: AuthUser, @Query('history') h?: string) { return this.delivery.list(u, h === 'true'); }
  @UserTypes('driver') @Post('assignments/:id/accept') @HttpCode(200) accept(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.delivery.accept(u, id); }
  @UserTypes('driver') @Post('assignments/:id/decline') @HttpCode(200) decline(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonOnlyDto) { return this.delivery.decline(u, id, b.reason); }
  @UserTypes('driver') @Post('assignments/:id/pickup') @HttpCode(200) pickup(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.PickupDto) { return this.delivery.pickup(u, id, b.trackingNo, b); }
  @UserTypes('driver') @Post('assignments/:id/deliver') @HttpCode(200) deliver(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.DeliverDto) { return this.delivery.deliver(u, id, b.code, b); }
  @UserTypes('driver') @Post('assignments/:id/fail') @HttpCode(200) fail(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonOnlyDto) { return this.delivery.fail(u, id, b.reason, b); }
  @UserTypes('driver') @Get('cash') cash(@CurrentUser() u: AuthUser) { return this.delivery.cashBalance(u); }
}

@Controller('v1/track')
export class TrackingController {
  constructor(private tracking: TrackingService) {}
  @Public() @RateLimit('auth') @Get(':trackingNo') track(@Param('trackingNo') n: string) { return this.tracking.byNumber(n); }
}

@Controller('v1/admin')
@UserTypes('staff')
export class AdminLogisticsController {
  constructor(private drivers: DriversService, private dispatch: DispatchService, private fleet: FleetService) {}
  @Post('zones') zone(@CurrentUser() u: AuthUser, @Body() b: D.ZoneDto) { return this.drivers.createZone(u, b); }
  @Get('drivers') listDrivers(@CurrentUser() u: AuthUser, @Query('status') s?: string) { return this.drivers.list(u, s); }
  @Post('drivers/:id/decision') @HttpCode(200)
  decide(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.DriverDecisionDto) { return this.drivers.decide(u, id, b.status, b.reason, b); }

  @Get('dispatch/board') board(@CurrentUser() u: AuthUser) { return this.dispatch.board(u); }
  @Get('dispatch/orders/:id/suggestions') suggest(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.dispatch.suggest(u, id); }
  @Post('dispatch/orders/:id/assign')
  assign(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.AssignDto) { return this.dispatch.assign(u, id, b.driverId, b.reason); }
  @Post('dispatch/assignments/:id/cancel') @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonOnlyDto) { return this.dispatch.cancel(u, id, b.reason); }

  @Post('vehicles') vehicle(@CurrentUser() u: AuthUser, @Body() b: D.VehicleDto) { return this.fleet.createVehicle(u, b); }
  @Post('vehicles/:id/documents') doc(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.VehicleDocDto) { return this.fleet.addDocument(u, id, b); }
  @Post('vehicles/:id/assign') assignVehicle(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.VehicleAssignDto) { return this.fleet.assignDriver(u, id, b.driverId); }
  @Post('vehicles/:id/release') @HttpCode(204) release(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.fleet.releaseDriver(u, id); }
  @Post('vehicles/:id/maintenance') maint(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.MaintenanceDto) { return this.fleet.addMaintenance(u, id, b); }
  @Get('vehicles/:id/costs') costs(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.fleet.costs(u, id); }
  @Get('fleet/expiring') expiring(@CurrentUser() u: AuthUser, @Query('days') days?: string) { return this.fleet.expiring(u, Math.min(Math.max(Number(days ?? 30) || 30, 0), 365)); }
}

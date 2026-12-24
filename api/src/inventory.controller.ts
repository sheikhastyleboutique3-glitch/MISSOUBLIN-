import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, UserTypes } from './common/auth.guard';
import { AuthUser } from './modules/identity/auth.service';
import { InventoryService } from './modules/inventory/inventory.service';
import { AdjustmentsService } from './modules/inventory/adjustments.service';
import * as D from './api.dto';

@Controller('v1/admin/inventory')
@UserTypes('staff')
export class InventoryController {
  constructor(private inv: InventoryService, private adj: AdjustmentsService) {}
  @Post('warehouses') warehouse(@CurrentUser() u: AuthUser, @Body() b: D.WarehouseDto) { return this.inv.createWarehouse(u, b); }
  @Get('warehouses') warehouses(@CurrentUser() u: AuthUser) { return this.inv.listWarehouses(u); }
  @Post('warehouses/:id/locations') location(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.LocationCodeDto) { return this.inv.addLocation(u, id, b.code); }
  @Get('warehouses/:id/stock') stock(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.inv.stock(u, id); }

  @Post('items') item(@CurrentUser() u: AuthUser, @Body() b: D.ItemDto) { return this.inv.createItem(u, b); }
  @Get('items') items(@CurrentUser() u: AuthUser, @Query('q') q?: string) { return this.inv.listItems(u, q); }
  @Get('items/barcode/:code') barcode(@CurrentUser() u: AuthUser, @Param('code') code: string) { return this.inv.byBarcode(u, code); }
  @Put('items/:id/levels') levels(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.LevelsDto) { return this.inv.setLevels(u, b.warehouseId, id, b.min, b.max); }

  @Post('receipts') receipt(@CurrentUser() u: AuthUser, @Body() b: D.ReceiptDto) { return this.inv.receive(u, b); }
  @Post('issues') issue(@CurrentUser() u: AuthUser, @Body() b: D.IssueDto) { return this.inv.issue(u, b); }
  @Post('transfers') transfer(@CurrentUser() u: AuthUser, @Body() b: D.TransferDto) { return this.inv.transfer(u, b); }
  @Get('movements') movements(@CurrentUser() u: AuthUser, @Query('warehouseId') w?: string, @Query('itemId') i?: string) { return this.inv.movements(u, { warehouseId: w, itemId: i }); }

  @Post('adjustments') adjustment(@CurrentUser() u: AuthUser, @Body() b: D.AdjustmentDto) { return this.adj.request(u, b); }
  @Post('counts') start(@CurrentUser() u: AuthUser, @Body() b: D.StartCountDto) { return this.adj.startCount(u, b.warehouseId); }
  @Get('counts/:id') count(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.adj.getCount(u, id); }
  @Put('counts/:id/lines') lines(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.CountLinesDto) { return this.adj.setLines(u, id, b.lines); }
  @Post('counts/:id/submit') @HttpCode(200) submit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.adj.submit(u, id); }
  @Post('counts/:id/cancel') @HttpCode(200) cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: D.ReasonDto) { return this.adj.cancel(u, id, b.reason); }

  @Get('reports/low-stock') low(@CurrentUser() u: AuthUser) { return this.inv.lowStock(u); }
  @Get('reports/expiring') expiring(@CurrentUser() u: AuthUser, @Query('days') d?: string) { return this.inv.expiring(u, Math.min(Math.max(Number(d ?? 30) || 30, 0), 365)); }
  @Get('reports/valuation') valuation(@CurrentUser() u: AuthUser) { return this.inv.valuation(u); }
}

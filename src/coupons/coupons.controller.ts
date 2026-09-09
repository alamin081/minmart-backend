import {
  Controller, Get, Post, Patch, Delete, Body,
  Param, ParseIntPipe, UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam } from '@nestjs/swagger';
import { CouponsService } from './coupons.service';
import { CreateCouponDto } from './dto/create-coupon.dto';
import { ValidateCouponDto } from './dto/validate-coupon.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Coupons')
@ApiBearerAuth('access-token')
@Controller('coupons')
export class CouponsController {
  constructor(private readonly couponsService: CouponsService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Create a new coupon (Admin)' })
  @ApiStandardErrors()
  create(@Body() dto: CreateCouponDto) {
    return this.couponsService.create(dto);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiOperation({ summary: 'List all coupons (Admin/Manager)' })
  @ApiStandardErrors()
  findAll() {
    return this.couponsService.findAll();
  }

  @Post('validate')
  @ApiOperation({ summary: 'Validate a coupon code against an order amount' })
  @ApiStandardErrors()
  validateCoupon(
    @CurrentUser('sub') userId: number,
    @Body() dto: ValidateCouponDto,
  ) {
    return this.couponsService.validate(userId, dto);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Update a coupon (Admin)' })
  @ApiParam({ name: 'id', description: 'Coupon ID', example: 1 })
  @ApiStandardErrors()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: Partial<CreateCouponDto>,
  ) {
    return this.couponsService.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Soft-delete a coupon (Admin)' })
  @ApiParam({ name: 'id', description: 'Coupon ID', example: 1 })
  @ApiStandardErrors()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('sub') userId: number,
  ) {
    return this.couponsService.remove(id, userId);
  }

  @Patch(':id/restore')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Restore a soft-deleted coupon (Admin)' })
  @ApiParam({ name: 'id', description: 'Coupon ID', example: 1 })
  @ApiStandardErrors()
  restore(@Param('id', ParseIntPipe) id: number) {
    return this.couponsService.restore(id);
  }
}

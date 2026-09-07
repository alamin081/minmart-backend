import {
  Controller, Get, Post, Patch, Put, Delete, Body, Param,
  Query, Res, ParseIntPipe, UseGuards, UseInterceptors,
  UploadedFile, NotFoundException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiConsumes, ApiBody } from '@nestjs/swagger';
import { PromoBannersService } from './promo-banners.service';
import { StorageService } from '../storage/storage.service';
import { CreatePromoBannerDto } from './dto/create-promo-banner.dto';
import { UpdatePromoBannerDto } from './dto/update-promo-banner.dto';
import { QueryPromoBannerDto } from './dto/query-promo-banner.dto';
import { BulkBannerActionDto } from './dto/bulk-action.dto';
import { ReorderBannersDto } from './dto/reorder-banners.dto';
import { PlacementZone } from './entities/promo-banner.entity';
import { Public } from '../common/decorators/public.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permission } from '../common/enums/permission.enum';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiStandardErrors } from '../common/swagger';
import { Throttle } from '@nestjs/throttler';

@Throttle({ default: { limit: 500, ttl: 60000 } })
@ApiTags('Promo Banners')
@Controller('promo-banners')
export class PromoBannersController {
  constructor(
    private readonly service: PromoBannersService,
    private readonly storageService: StorageService,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // STATIC ROUTES FIRST (must come before :id parameterized routes)
  // ═══════════════════════════════════════════════════════════════

  @Public()
  @Get('public')
  @ApiOperation({ summary: 'Get all active banners grouped by zone (public)' })
  @ApiStandardErrors()
  findAllActive() {
    return this.service.findAllActive();
  }

  @Public()
  @Get('public/:zone')
  @ApiOperation({ summary: 'Get active banners for a specific zone (public)' })
  @ApiParam({ name: 'zone', description: 'Placement zone', enum: PlacementZone })
  @ApiStandardErrors()
  findActiveByZone(@Param('zone') zone: PlacementZone) {
    return this.service.findActiveByZone(zone);
  }

  @Get('admin')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_READ)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List banners with search, filter, and pagination (Admin)' })
  @ApiStandardErrors()
  findAllAdmin(@Query() query: QueryPromoBannerDto) {
    return this.service.findAllAdmin(query);
  }

  @Get('admin/:id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_READ)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get banner by ID (Admin)' })
  @ApiParam({ name: 'id', description: 'Banner ID', example: 1 })
  @ApiStandardErrors()
  findById(@Param('id', ParseIntPipe) id: number) {
    return this.service.findById(id);
  }

  @Post('bulk')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Bulk enable/disable/delete banners (Admin)' })
  @ApiStandardErrors()
  bulkAction(
    @Body() dto: BulkBannerActionDto,
    @CurrentUser('id') userId: number,
  ) {
    return this.service.bulkAction(dto, userId);
  }

  @Put('reorder')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Reorder banners within a placement zone (Admin)' })
  @ApiStandardErrors()
  reorder(@Body() dto: ReorderBannersDto) {
    return this.service.reorder(dto);
  }

  // ═══════════════════════════════════════════════════════════════
  // PARAMETERIZED ROUTES (must come after static routes)
  // ═══════════════════════════════════════════════════════════════

  @Public()
  @Get(':id/raw')
  @ApiOperation({ summary: 'Serve raw banner image binary (public)' })
  @ApiParam({ name: 'id', description: 'Banner ID', example: 1 })
  async serveRawImage(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ) {
    const banner = await this.service.getRawImage(id);
    if (!banner) throw new NotFoundException('Banner not found');

    // Use pre-signed URL for S3 images
    if (banner.media_asset_id) {
      const url = await this.storageService.getServingUrl(banner.media_asset_id);
      res.redirect(url);
      return;
    }

    // Legacy fallback
    if (banner.image_url) {
      res.redirect(banner.image_url);
    } else {
      throw new NotFoundException('No image data available');
    }
  }

  @Post()
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_CREATE)
  @UseInterceptors(FileInterceptor('image'))
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Create a promo banner with optional image (Admin)' })
  @ApiConsumes('multipart/form-data')
  @ApiStandardErrors()
  create(
    @Body() dto: CreatePromoBannerDto,
    @CurrentUser('id') userId: number,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.service.create(dto, userId, file);
  }

  @Patch(':id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  @UseInterceptors(FileInterceptor('image'))
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update a promo banner (Admin)' })
  @ApiParam({ name: 'id', description: 'Banner ID', example: 1 })
  @ApiConsumes('multipart/form-data')
  @ApiStandardErrors()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePromoBannerDto,
    @CurrentUser('id') userId: number,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.service.update(id, dto, userId, file);
  }

  @Delete(':id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_DELETE)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Soft-delete a promo banner (Admin)' })
  @ApiParam({ name: 'id', description: 'Banner ID', example: 1 })
  @ApiStandardErrors()
  softDelete(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId: number,
  ) {
    return this.service.softDelete(id, userId);
  }

  @Patch(':id/restore')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Restore a soft-deleted banner (Admin)' })
  @ApiParam({ name: 'id', description: 'Banner ID', example: 1 })
  @ApiStandardErrors()
  restore(@Param('id', ParseIntPipe) id: number) {
    return this.service.restore(id);
  }

  @Post(':id/image')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  @UseInterceptors(FileInterceptor('image'))
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Upload/replace banner image (Admin)' })
  @ApiParam({ name: 'id', description: 'Banner ID', example: 1 })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { image: { type: 'string', format: 'binary' } }, required: ['image'] } })
  @ApiStandardErrors()
  uploadImage(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser('id') userId: number,
  ) {
    return this.service.uploadImage(id, file, userId);
  }

  @Delete(':id/image')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Remove banner image (Admin)' })
  @ApiParam({ name: 'id', description: 'Banner ID', example: 1 })
  @ApiStandardErrors()
  removeImage(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId: number,
  ) {
    return this.service.removeImage(id, userId);
  }
}

import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Res,
  ParseIntPipe,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  NotFoundException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { PromoBannersService } from './promo-banners.service';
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

@Controller('promo-banners')
export class PromoBannersController {
  constructor(private readonly service: PromoBannersService) {}

  // ═══════════════════════════════════════════════════════════════
  // STATIC ROUTES FIRST (must come before :id parameterized routes)
  // ═══════════════════════════════════════════════════════════════

  /**
   * Public: get all active banners grouped by zone.
   */
  @Public()
  @Get('public')
  findAllActive() {
    return this.service.findAllActive();
  }

  /**
   * Public: get active banners for a specific zone.
   */
  @Public()
  @Get('public/:zone')
  findActiveByZone(@Param('zone') zone: PlacementZone) {
    return this.service.findActiveByZone(zone);
  }

  /**
   * Admin: list banners with search, filter, and pagination.
   */
  @Get('admin')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_READ)
  findAllAdmin(@Query() query: QueryPromoBannerDto) {
    return this.service.findAllAdmin(query);
  }

  /**
   * Admin: get single banner by ID.
   */
  @Get('admin/:id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_READ)
  findById(@Param('id', ParseIntPipe) id: number) {
    return this.service.findById(id);
  }

  /**
   * Admin: bulk enable/disable/delete banners.
   */
  @Post('bulk')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  bulkAction(
    @Body() dto: BulkBannerActionDto,
    @CurrentUser('id') userId: number,
  ) {
    return this.service.bulkAction(dto, userId);
  }

  /**
   * Admin: reorder banners within a placement zone.
   */
  @Put('reorder')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  reorder(@Body() dto: ReorderBannersDto) {
    return this.service.reorder(dto);
  }

  // ═══════════════════════════════════════════════════════════════
  // PARAMETERIZED ROUTES (must come after static routes)
  // ═══════════════════════════════════════════════════════════════

  /**
   * Public: serve raw image binary (for DB storage mode).
   */
  @Public()
  @Get(':id/raw')
  async serveRawImage(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ) {
    const banner = await this.service.getRawImage(id);
    if (!banner) throw new NotFoundException('Banner not found');

    if (banner.image_data) {
      res.set({
        'Content-Type': banner.mime_type || 'image/jpeg',
        'Content-Length': banner.image_data.length.toString(),
        'Cache-Control': 'public, max-age=86400',
      });
      res.send(banner.image_data);
    } else if (banner.image_url) {
      res.redirect(banner.image_url);
    } else {
      throw new NotFoundException('No image data available');
    }
  }

  /**
   * Admin: create banner (multipart/form-data with optional image).
   */
  @Post()
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_CREATE)
  @UseInterceptors(FileInterceptor('image'))
  create(
    @Body() dto: CreatePromoBannerDto,
    @CurrentUser('id') userId: number,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.service.create(dto, userId, file);
  }

  /**
   * Admin: update banner.
   */
  @Patch(':id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  @UseInterceptors(FileInterceptor('image'))
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePromoBannerDto,
    @CurrentUser('id') userId: number,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.service.update(id, dto, userId, file);
  }

  /**
   * Admin: soft delete banner.
   */
  @Delete(':id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_DELETE)
  softDelete(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId: number,
  ) {
    return this.service.softDelete(id, userId);
  }

  /**
   * Admin: restore soft-deleted banner.
   */
  @Patch(':id/restore')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  restore(@Param('id', ParseIntPipe) id: number) {
    return this.service.restore(id);
  }

  /**
   * Admin: upload/replace image for a banner.
   */
  @Post(':id/image')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  @UseInterceptors(FileInterceptor('image'))
  uploadImage(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser('id') userId: number,
  ) {
    return this.service.uploadImage(id, file, userId);
  }

  /**
   * Admin: remove image from banner.
   */
  @Delete(':id/image')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  removeImage(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId: number,
  ) {
    return this.service.removeImage(id, userId);
  }
}

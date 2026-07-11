import {
  Controller,
  Get,
  Patch,
  Param,
  Body,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { HomepageLayoutsService } from './homepage-layouts.service';
import { UpdateLayoutConfigDto } from './dto/update-layout-config.dto';
import { Public } from '../common/decorators/public.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permission } from '../common/enums/permission.enum';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@Controller('homepage-layouts')
export class HomepageLayoutsController {
  constructor(private readonly service: HomepageLayoutsService) {}

  // ═══════════════════════════════════════════════════════════════
  // PUBLIC ENDPOINTS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Public: Retrieve active layout configurations.
   */
  @Public()
  @Get('public')
  findPublicActive() {
    return this.service.findPublicActive();
  }

  // ═══════════════════════════════════════════════════════════════
  // ADMIN ENDPOINTS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Admin: Retrieve all configurations (both active and inactive).
   */
  @Get('admin')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_READ)
  findAllAdmin() {
    return this.service.findAllAdmin();
  }

  /**
   * Admin: Retrieve detail of a single configuration by ID.
   */
  @Get('admin/:id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_READ)
  findById(@Param('id', ParseIntPipe) id: number) {
    return this.service.findOneById(id);
  }

  /**
   * Admin: Update layout settings for a zone.
   */
  @Patch(':id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateLayoutConfigDto,
    @CurrentUser('id') userId: number,
  ) {
    return this.service.update(id, dto, userId);
  }
}

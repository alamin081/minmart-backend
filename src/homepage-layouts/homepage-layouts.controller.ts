import {
  Controller, Get, Patch, Param, Body,
  ParseIntPipe, UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam } from '@nestjs/swagger';
import { HomepageLayoutsService } from './homepage-layouts.service';
import { UpdateLayoutConfigDto } from './dto/update-layout-config.dto';
import { Public } from '../common/decorators/public.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permission } from '../common/enums/permission.enum';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Homepage Layouts')
@Controller('homepage-layouts')
export class HomepageLayoutsController {
  constructor(private readonly service: HomepageLayoutsService) {}

  // ═══════════════════════════════════════════════════════════════
  // PUBLIC ENDPOINTS
  // ═══════════════════════════════════════════════════════════════

  @Public()
  @Get('public')
  @ApiOperation({ summary: 'Get active homepage layout configurations (public)' })
  @ApiStandardErrors()
  findPublicActive() {
    return this.service.findPublicActive();
  }

  // ═══════════════════════════════════════════════════════════════
  // ADMIN ENDPOINTS
  // ═══════════════════════════════════════════════════════════════

  @Get('admin')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_READ)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get all layout configurations (Admin)' })
  @ApiStandardErrors()
  findAllAdmin() {
    return this.service.findAllAdmin();
  }

  @Get('admin/:id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_READ)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get layout configuration by ID (Admin)' })
  @ApiParam({ name: 'id', description: 'Layout config ID', example: 1 })
  @ApiStandardErrors()
  findById(@Param('id', ParseIntPipe) id: number) {
    return this.service.findOneById(id);
  }

  @Patch(':id')
  @UseGuards(PermissionsGuard)
  @Permissions(Permission.BANNERS_UPDATE)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update layout settings for a zone (Admin)' })
  @ApiParam({ name: 'id', description: 'Layout config ID', example: 1 })
  @ApiStandardErrors()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateLayoutConfigDto,
    @CurrentUser('id') userId: number,
  ) {
    return this.service.update(id, dto, userId);
  }
}

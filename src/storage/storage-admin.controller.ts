import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
} from '@nestjs/swagger';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiStandardErrors } from '../common/swagger';
import { StorageAdminService } from './storage-admin.service';
import { CreateStorageConfigDto } from './dto/create-storage-config.dto';
import { DataSource } from 'typeorm';

@ApiTags('Storage Admin')
@ApiBearerAuth('access-token')
@Controller('settings/storage')
@UseGuards(RolesGuard)
@Roles(Role.SUPER_ADMIN)
export class StorageAdminController {
  constructor(
    private readonly adminService: StorageAdminService,
    private readonly dataSource: DataSource,
  ) {}

  // ─── LIST ALL PROVIDERS ──────────────────────────────────────
  @Get('providers')
  @ApiOperation({ summary: 'List all storage configurations (credentials masked)' })
  @ApiStandardErrors()
  findAll() {
    return this.adminService.findAll();
  }

  // ─── CREATE PROVIDER ─────────────────────────────────────────
  @Post('providers')
  @ApiOperation({ summary: 'Create a new storage configuration' })
  @ApiStandardErrors()
  create(
    @Body() dto: CreateStorageConfigDto,
    @CurrentUser('id') userId: number,
  ) {
    return this.adminService.create(dto, userId);
  }

  // ─── TEST CONNECTIVITY ───────────────────────────────────────
  @Post('providers/:id/test')
  @ApiOperation({ summary: 'Test connectivity of a storage configuration' })
  @ApiParam({ name: 'id', description: 'Storage config ID', example: 1 })
  @ApiStandardErrors()
  testConnectivity(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.testConnectivity(id);
  }

  // ─── ACTIVATE PROVIDER ───────────────────────────────────────
  @Patch('providers/:id/activate')
  @ApiOperation({ summary: 'Activate a storage configuration (must be verified first)' })
  @ApiParam({ name: 'id', description: 'Storage config ID', example: 1 })
  @ApiStandardErrors()
  activate(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.activate(id);
  }

  // ─── DELETE PROVIDER ─────────────────────────────────────────
  @Delete('providers/:id')
  @ApiOperation({ summary: 'Delete a storage configuration (cannot be active)' })
  @ApiParam({ name: 'id', description: 'Storage config ID', example: 1 })
  @ApiStandardErrors()
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.remove(id);
  }

  // ─── MIGRATION STATUS ───────────────────────────────────────
  @Get('migration/status')
  @ApiOperation({ summary: 'Get legacy image migration progress per table' })
  @ApiStandardErrors()
  async getMigrationStatus() {
    const tables = [
      'product_images',
      'category_images',
      'collections',
      'promo_banners',
    ];

    const status: Record<string, any> = {};

    for (const table of tables) {
      const [counts] = await this.dataSource.query(
        `SELECT
           count(*) as total,
           count(*) FILTER (WHERE media_asset_id IS NOT NULL) as migrated,
           count(*) FILTER (WHERE media_asset_id IS NULL) as remaining
         FROM ${table}`,
      );

      // Count failures from migration_failures table
      let failedCount = 0;
      try {
        const [{ count }] = await this.dataSource.query(
          `SELECT count(*) as count FROM migration_failures WHERE source_table = $1`,
          [table],
        );
        failedCount = parseInt(count, 10);
      } catch {
        // Table may not exist yet if migration hasn't been run
      }

      status[table] = {
        total: parseInt(counts.total, 10),
        migrated: parseInt(counts.migrated, 10),
        remaining: parseInt(counts.remaining, 10),
        failed: failedCount,
      };
    }

    return { success: true, data: status };
  }
}

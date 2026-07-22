import { Controller, Get, Patch, Body, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiBody } from '@nestjs/swagger';
import { SettingsService } from './settings.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Settings')
@ApiBearerAuth('access-token')
@Controller('settings')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN, Role.SUPER_ADMIN)
export class SettingsController {
  constructor(private readonly service: SettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Get all system settings (Admin)' })
  @ApiStandardErrors()
  findAll() { return this.service.findAll(); }

  @Patch()
  @ApiOperation({ summary: 'Bulk update system settings (Admin)' })
  @ApiBody({ schema: { type: 'object', properties: { settings: { type: 'array', items: { type: 'object', properties: { key: { type: 'string', example: 'delivery_fee' }, value: { example: 60 } }, required: ['key', 'value'] } } }, required: ['settings'] } })
  @ApiStandardErrors()
  bulkUpdate(@Body() dto: { settings: { key: string; value: any }[] }) {
    return this.service.bulkUpdate(dto.settings);
  }
}

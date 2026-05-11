import { Controller, Get, Patch, Body, UseGuards } from '@nestjs/common';
import { SettingsService } from './settings.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';

@Controller('settings')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN, Role.SUPER_ADMIN)
export class SettingsController {
  constructor(private readonly service: SettingsService) {}

  @Get()
  findAll() { return this.service.findAll(); }

  @Patch()
  bulkUpdate(@Body() dto: { settings: { key: string; value: any }[] }) {
    return this.service.bulkUpdate(dto.settings);
  }
}

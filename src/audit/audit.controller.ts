import {
  Controller, Get, Query, Param, ParseIntPipe, UseGuards,
} from '@nestjs/common';
import { AuditService } from './audit.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';

@Controller('audit')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN, Role.SUPER_ADMIN)
export class AuditController {
  constructor(private readonly service: AuditService) {}

  @Get()
  findAll(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('entity_type') entityType?: string,
    @Query('action') action?: string,
    @Query('user_id') userId?: number,
  ) {
    return this.service.findAll({
      page: page ? +page : 1,
      limit: limit ? +limit : 20,
      entityType,
      action,
      userId: userId ? +userId : undefined,
    });
  }

  @Get(':entityType/:entityId')
  getEntityHistory(
    @Param('entityType') entityType: string,
    @Param('entityId', ParseIntPipe) entityId: number,
  ) {
    return this.service.getEntityHistory(entityType, entityId);
  }
}

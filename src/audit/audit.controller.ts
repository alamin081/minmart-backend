import {
  Controller, Get, Query, Param, ParseIntPipe, UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiQuery } from '@nestjs/swagger';
import { AuditService } from './audit.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Audit')
@ApiBearerAuth('access-token')
@Controller('audit')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN, Role.SUPER_ADMIN)
export class AuditController {
  constructor(private readonly service: AuditService) {}

  @Get()
  @ApiOperation({ summary: 'List audit logs (Admin/Super Admin)' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'entity_type', required: false, description: 'Filter by entity type', example: 'product' })
  @ApiQuery({ name: 'action', required: false, description: 'Filter by action', example: 'CREATE' })
  @ApiQuery({ name: 'user_id', required: false, description: 'Filter by user ID', example: 1 })
  @ApiStandardErrors()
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
      entityType, action,
      userId: userId ? +userId : undefined,
    });
  }

  @Get(':entityType/:entityId')
  @ApiOperation({ summary: 'Get audit history for a specific entity' })
  @ApiParam({ name: 'entityType', description: 'Entity type', example: 'product' })
  @ApiParam({ name: 'entityId', description: 'Entity ID', example: 1 })
  @ApiStandardErrors()
  getEntityHistory(
    @Param('entityType') entityType: string,
    @Param('entityId', ParseIntPipe) entityId: number,
  ) {
    return this.service.getEntityHistory(entityType, entityId);
  }
}

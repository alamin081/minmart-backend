import { Controller, Get, Post, Delete, Body, Param, ParseIntPipe, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiBody } from '@nestjs/swagger';
import { TagsService } from './tags.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { Public } from '../common/decorators/public.decorator';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Tags')
@Controller('tags')
export class TagsController {
  constructor(private readonly tagsService: TagsService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Create a tag (Admin)' })
  @ApiBody({ schema: { type: 'object', properties: { name: { type: 'string', example: 'organic' } }, required: ['name'] } })
  @ApiStandardErrors()
  create(@Body() dto: { name: string }) {
    return this.tagsService.create(dto);
  }

  @Get()
  @Public()
  @ApiOperation({ summary: 'List all tags (public)' })
  @ApiStandardErrors()
  findAll() {
    return this.tagsService.findAll();
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Delete a tag (Admin)' })
  @ApiParam({ name: 'id', description: 'Tag ID', example: 1 })
  @ApiStandardErrors()
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.tagsService.remove(id);
  }
}

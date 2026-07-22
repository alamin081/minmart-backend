import { Controller, Get, Post, Patch, Delete, Body, Param, ParseIntPipe, Request } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam } from '@nestjs/swagger';
import { UserAddressesService } from './user-addresses.service';
import { CreateUserAddressDto } from './dto/create-user-address.dto';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('User Addresses')
@ApiBearerAuth('access-token')
@Controller('addresses')
export class UserAddressesController {
  constructor(private readonly service: UserAddressesService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new address' })
  @ApiStandardErrors()
  create(@Request() req: any, @Body() dto: CreateUserAddressDto) {
    return this.service.create(req.user.sub, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List all addresses for current user' })
  @ApiStandardErrors()
  findAll(@Request() req: any) {
    return this.service.findByUser(req.user.sub);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update an address' })
  @ApiParam({ name: 'id', description: 'Address ID', example: 1 })
  @ApiStandardErrors()
  update(@Param('id', ParseIntPipe) id: number, @Request() req: any, @Body() dto: CreateUserAddressDto) {
    return this.service.update(id, req.user.sub, dto);
  }

  @Patch(':id/default')
  @ApiOperation({ summary: 'Set an address as default' })
  @ApiParam({ name: 'id', description: 'Address ID', example: 1 })
  @ApiStandardErrors()
  setDefault(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.setDefault(id, req.user.sub);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete an address' })
  @ApiParam({ name: 'id', description: 'Address ID', example: 1 })
  @ApiStandardErrors()
  remove(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.remove(id, req.user.sub);
  }
}

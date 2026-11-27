import { Controller, Get, Post, Patch, Delete, Body, Param, ParseIntPipe } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam } from '@nestjs/swagger';
import { UserAddressesService } from './user-addresses.service';
import { CreateUserAddressDto } from './dto/create-user-address.dto';
import { UpdateUserAddressDto } from './dto/update-user-address.dto';
import { ApiStandardErrors } from '../common/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('User Addresses')
@ApiBearerAuth('access-token')
@Controller('addresses')
export class UserAddressesController {
  constructor(private readonly service: UserAddressesService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new address' })
  @ApiStandardErrors()
  create(@CurrentUser('sub') userId: number, @Body() dto: CreateUserAddressDto) {
    return this.service.create(userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List all addresses for current user' })
  @ApiStandardErrors()
  findAll(@CurrentUser('sub') userId: number) {
    return this.service.findByUser(userId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update an address' })
  @ApiParam({ name: 'id', description: 'Address ID', example: 1 })
  @ApiStandardErrors()
  update(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('sub') userId: number,
    @Body() dto: UpdateUserAddressDto,
  ) {
    return this.service.update(id, userId, dto);
  }

  @Patch(':id/default')
  @ApiOperation({ summary: 'Set an address as default' })
  @ApiParam({ name: 'id', description: 'Address ID', example: 1 })
  @ApiStandardErrors()
  setDefault(@Param('id', ParseIntPipe) id: number, @CurrentUser('sub') userId: number) {
    return this.service.setDefault(id, userId);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete an address' })
  @ApiParam({ name: 'id', description: 'Address ID', example: 1 })
  @ApiStandardErrors()
  remove(@Param('id', ParseIntPipe) id: number, @CurrentUser('sub') userId: number) {
    return this.service.remove(id, userId);
  }
}

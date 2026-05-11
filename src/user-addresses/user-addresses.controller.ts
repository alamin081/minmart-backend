import { Controller, Get, Post, Patch, Delete, Body, Param, ParseIntPipe, Request } from '@nestjs/common';
import { UserAddressesService } from './user-addresses.service';

@Controller('addresses')
export class UserAddressesController {
  constructor(private readonly service: UserAddressesService) {}

  @Post()
  create(@Request() req: any, @Body() dto: any) {
    return this.service.create(req.user.sub, dto);
  }

  @Get()
  findAll(@Request() req: any) {
    return this.service.findByUser(req.user.sub);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Request() req: any, @Body() dto: any) {
    return this.service.update(id, req.user.sub, dto);
  }

  @Patch(':id/default')
  setDefault(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.setDefault(id, req.user.sub);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.remove(id, req.user.sub);
  }
}

import {
  Controller, Get, Post, Patch, Delete, Body,
  Param, Query, ParseIntPipe, UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiBody } from '@nestjs/swagger';
import { ReviewsService } from './reviews.service';
import { CreateReviewDto } from './dto/create-review.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Reviews')
@Controller('reviews')
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Post()
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Create a product review' })
  @ApiStandardErrors()
  create(
    @CurrentUser('sub') userId: number,
    @Body() dto: CreateReviewDto,
  ) {
    return this.reviewsService.create(userId, dto);
  }

  @Public()
  @Get('product/:productId')
  @ApiOperation({ summary: 'Get reviews for a product (paginated)' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 10 })
  @ApiStandardErrors()
  findByProduct(
    @Param('productId', ParseIntPipe) productId: number,
    @Query('page') page = 1,
    @Query('limit') limit = 10,
  ) {
    return this.reviewsService.findByProduct(productId, +page, +limit);
  }

  @Patch(':id')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update own review' })
  @ApiParam({ name: 'id', description: 'Review ID', example: 1 })
  @ApiBody({ schema: { type: 'object', properties: { rating: { type: 'number', example: 5, minimum: 1, maximum: 5 }, comment: { type: 'string', example: 'Updated review text' } } } })
  @ApiStandardErrors()
  update(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('sub') userId: number,
    @Body() data: { rating?: number; comment?: string },
  ) {
    return this.reviewsService.update(id, userId, data);
  }

  @Delete(':id')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Delete own review' })
  @ApiParam({ name: 'id', description: 'Review ID', example: 1 })
  @ApiStandardErrors()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('sub') userId: number,
  ) {
    return this.reviewsService.remove(id, userId);
  }

  @Delete(':id/admin')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Admin-delete any review (Admin)' })
  @ApiParam({ name: 'id', description: 'Review ID', example: 1 })
  @ApiStandardErrors()
  adminRemove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('sub') userId: number,
  ) {
    return this.reviewsService.remove(id, userId, true);
  }
}

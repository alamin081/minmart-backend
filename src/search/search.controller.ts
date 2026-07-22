import { Controller, Get, Post, Query, Param, ParseIntPipe, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiQuery } from '@nestjs/swagger';
import { SearchService, SearchOptions } from './search.service';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Search')
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  // ─── Primary search endpoint ───────────────────────────────────

  @Public()
  @Get()
  @ApiOperation({ summary: 'Search products with filters and sorting' })
  @ApiQuery({ name: 'q', required: true, description: 'Search query', example: 'rice' })
  @ApiQuery({ name: 'category', required: false, description: 'Category ID filter' })
  @ApiQuery({ name: 'brand', required: false, description: 'Brand ID filter' })
  @ApiQuery({ name: 'tags', required: false, description: 'Comma-separated tags', example: 'organic,new' })
  @ApiQuery({ name: 'minPrice', required: false, example: 50 })
  @ApiQuery({ name: 'maxPrice', required: false, example: 500 })
  @ApiQuery({ name: 'inStock', required: false, enum: ['true', 'false'] })
  @ApiQuery({ name: 'rating', required: false, description: 'Minimum rating', example: 4 })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'sort', required: false, enum: ['relevance', 'price_asc', 'price_desc', 'rating', 'newest'] })
  @ApiStandardErrors()
  search(
    @Query('q') query: string,
    @Query('category') categoryId?: number,
    @Query('brand') brandId?: number,
    @Query('tags') tags?: string,
    @Query('minPrice') minPrice?: number,
    @Query('maxPrice') maxPrice?: number,
    @Query('inStock') inStock?: string,
    @Query('rating') minRating?: number,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('sort') sort?: 'relevance' | 'price_asc' | 'price_desc' | 'rating' | 'newest',
  ) {
    const options: SearchOptions = {
      query,
      categoryId: categoryId ? +categoryId : undefined,
      brandId: brandId ? +brandId : undefined,
      tags: tags ? tags.split(',').map(t => t.trim()).filter(Boolean) : undefined,
      minPrice: minPrice ? +minPrice : undefined,
      maxPrice: maxPrice ? +maxPrice : undefined,
      inStock: inStock === 'true',
      minRating: minRating ? +minRating : undefined,
      page: +page,
      limit: +limit,
      sort: sort || 'relevance',
    };
    return this.searchService.search(options);
  }

  // ─── Autocomplete / Suggestions ────────────────────────────────

  @Public()
  @Get('suggestions')
  @ApiOperation({ summary: 'Get search suggestions / autocomplete' })
  @ApiQuery({ name: 'q', required: true, description: 'Partial search query', example: 'ric' })
  @ApiQuery({ name: 'limit', required: false, example: 10 })
  @ApiStandardErrors()
  suggestions(
    @Query('q') query: string,
    @Query('limit') limit = 10,
  ) {
    return this.searchService.getSuggestions(query, +limit);
  }

  // ─── Legacy endpoints (backward compatible) ────────────────────

  @Public()
  @Get('global')
  @ApiOperation({ summary: 'Global search (legacy)' })
  @ApiQuery({ name: 'q', required: true, example: 'rice' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiStandardErrors()
  globalSearch(
    @Query('q') query: string,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
  ) {
    return this.searchService.globalSearch(query, +page, +limit);
  }

  @Public()
  @Get('filter')
  @ApiOperation({ summary: 'Filtered search (legacy)' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'category_id', required: false })
  @ApiQuery({ name: 'brand_id', required: false })
  @ApiQuery({ name: 'min_price', required: false })
  @ApiQuery({ name: 'max_price', required: false })
  @ApiQuery({ name: 'in_stock', required: false, enum: ['true', 'false'] })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'sort', required: false, enum: ['price_asc', 'price_desc', 'rating', 'newest'] })
  @ApiStandardErrors()
  filteredSearch(
    @Query('q') query?: string,
    @Query('category_id') categoryId?: number,
    @Query('brand_id') brandId?: number,
    @Query('min_price') minPrice?: number,
    @Query('max_price') maxPrice?: number,
    @Query('in_stock') inStock?: string,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('sort') sortBy?: 'price_asc' | 'price_desc' | 'rating' | 'newest',
  ) {
    return this.searchService.filteredSearch({
      query,
      categoryId: categoryId ? +categoryId : undefined,
      brandId: brandId ? +brandId : undefined,
      minPrice: minPrice ? +minPrice : undefined,
      maxPrice: maxPrice ? +maxPrice : undefined,
      inStock: inStock === 'true',
      page: +page,
      limit: +limit,
      sortBy,
    });
  }

  // ─── Analytics (Admin only) ────────────────────────────────────

  @Get('analytics/popular')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get popular search terms (Admin)' })
  @ApiQuery({ name: 'limit', required: false, example: 10 })
  @ApiQuery({ name: 'days', required: false, example: 30 })
  @ApiStandardErrors()
  getPopularSearches(
    @Query('limit') limit = 10,
    @Query('days') days = 30,
  ) {
    return this.searchService.getPopularSearches(+limit, +days);
  }

  @Get('analytics/zero-results')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get zero-result search terms (Admin)' })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'days', required: false, example: 30 })
  @ApiStandardErrors()
  getZeroResultSearches(
    @Query('limit') limit = 20,
    @Query('days') days = 30,
  ) {
    return this.searchService.getZeroResultSearches(+limit, +days);
  }

  @Post('analytics/click/:logId/:productId')
  @Public()
  @ApiOperation({ summary: 'Track a search result click (public)' })
  @ApiParam({ name: 'logId', description: 'Search log ID', example: 1 })
  @ApiParam({ name: 'productId', description: 'Clicked product ID', example: 5 })
  trackClick(
    @Param('logId', ParseIntPipe) logId: number,
    @Param('productId', ParseIntPipe) productId: number,
  ) {
    return this.searchService.trackClick(logId, productId);
  }
}

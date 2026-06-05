import { Controller, Get, Post, Query, Param, ParseIntPipe, UseGuards } from '@nestjs/common';
import { SearchService, SearchOptions } from './search.service';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';

@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  // ─── Primary search endpoint ───────────────────────────────────

  @Public()
  @Get()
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
  suggestions(
    @Query('q') query: string,
    @Query('limit') limit = 10,
  ) {
    return this.searchService.getSuggestions(query, +limit);
  }

  // ─── Legacy endpoints (backward compatible) ────────────────────

  @Public()
  @Get('global')
  globalSearch(
    @Query('q') query: string,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
  ) {
    return this.searchService.globalSearch(query, +page, +limit);
  }

  @Public()
  @Get('filter')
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
  getPopularSearches(
    @Query('limit') limit = 10,
    @Query('days') days = 30,
  ) {
    return this.searchService.getPopularSearches(+limit, +days);
  }

  @Get('analytics/zero-results')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  getZeroResultSearches(
    @Query('limit') limit = 20,
    @Query('days') days = 30,
  ) {
    return this.searchService.getZeroResultSearches(+limit, +days);
  }

  @Post('analytics/click/:logId/:productId')
  @Public()
  trackClick(
    @Param('logId', ParseIntPipe) logId: number,
    @Param('productId', ParseIntPipe) productId: number,
  ) {
    return this.searchService.trackClick(logId, productId);
  }
}

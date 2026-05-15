import { Controller, Get, Query } from '@nestjs/common';
import { SearchService } from './search.service';
import { Public } from '../common/decorators/public.decorator';

@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Public()
  @Get()
  search(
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
}

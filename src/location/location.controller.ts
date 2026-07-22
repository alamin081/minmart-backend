import { Controller, Post, Get, Body, Query, ParseFloatPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { LocationService } from './location.service';
import { Public } from '../common/decorators/public.decorator';
import { ReverseGeocodeDto } from './dto/reverse-geocode.dto';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Location')
@Controller('location')
export class LocationController {
  constructor(private readonly locationService: LocationService) {}

  // POST /api/v1/location/reverse-geocode
  @Public()
  @Post('reverse-geocode')
  @ApiOperation({ summary: 'Reverse geocode coordinates to address (public)' })
  @ApiStandardErrors()
  reverseGeocode(@Body() dto: ReverseGeocodeDto) {
    return this.locationService.reverseGeocode(dto.latitude, dto.longitude);
  }

  // GET /api/v1/location/serviceability?lat=23.8103&lng=90.4125
  @Public()
  @Get('serviceability')
  @ApiOperation({ summary: 'Check delivery serviceability for coordinates (public)' })
  @ApiQuery({ name: 'lat', required: true, example: 23.8103, description: 'Latitude' })
  @ApiQuery({ name: 'lng', required: true, example: 90.4125, description: 'Longitude' })
  @ApiStandardErrors()
  checkServiceability(
    @Query('lat', ParseFloatPipe) lat: number,
    @Query('lng', ParseFloatPipe) lng: number,
  ) {
    return this.locationService.checkServiceability(lat, lng);
  }

  // GET /api/v1/location/nearest-warehouse?lat=23.8103&lng=90.4125
  @Public()
  @Get('nearest-warehouse')
  @ApiOperation({ summary: 'Find nearest warehouse to coordinates (public)' })
  @ApiQuery({ name: 'lat', required: true, example: 23.8103, description: 'Latitude' })
  @ApiQuery({ name: 'lng', required: true, example: 90.4125, description: 'Longitude' })
  @ApiStandardErrors()
  findNearestWarehouse(
    @Query('lat', ParseFloatPipe) lat: number,
    @Query('lng', ParseFloatPipe) lng: number,
  ) {
    return this.locationService.findNearestWarehouse(lat, lng);
  }
}

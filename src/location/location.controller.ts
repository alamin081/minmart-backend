import { Controller, Post, Get, Body, Query, ParseFloatPipe } from '@nestjs/common';
import { LocationService } from './location.service';
import { Public } from '../common/decorators/public.decorator';
import { ReverseGeocodeDto } from './dto/reverse-geocode.dto';

@Controller('location')
export class LocationController {
  constructor(private readonly locationService: LocationService) {}

  // POST /api/v1/location/reverse-geocode
  @Public()
  @Post('reverse-geocode')
  reverseGeocode(@Body() dto: ReverseGeocodeDto) {
    return this.locationService.reverseGeocode(dto.latitude, dto.longitude);
  }

  // GET /api/v1/location/serviceability?lat=23.8103&lng=90.4125
  @Public()
  @Get('serviceability')
  checkServiceability(
    @Query('lat', ParseFloatPipe) lat: number,
    @Query('lng', ParseFloatPipe) lng: number,
  ) {
    return this.locationService.checkServiceability(lat, lng);
  }

  // GET /api/v1/location/nearest-warehouse?lat=23.8103&lng=90.4125
  @Public()
  @Get('nearest-warehouse')
  findNearestWarehouse(
    @Query('lat', ParseFloatPipe) lat: number,
    @Query('lng', ParseFloatPipe) lng: number,
  ) {
    return this.locationService.findNearestWarehouse(lat, lng);
  }
}

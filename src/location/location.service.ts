import { Injectable, BadRequestException, Optional } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Not, IsNull } from 'typeorm';
import { firstValueFrom } from 'rxjs';
import { Warehouse } from '../warehouses/entities/warehouse.entity';
import { UserAddress } from '../user-addresses/entities/user-address.entity';
import { RedisCacheService } from '../redis/redis-cache.service';
import { CACHE_KEYS, CACHE_TTLS } from '../redis/cache-keys';

const NOMINATIM_TIMEOUT_MS = 4_000;

@Injectable()
export class LocationService {
  constructor(
    private readonly httpService: HttpService,
    @InjectRepository(Warehouse) private readonly warehouseRepo: Repository<Warehouse>,
    @InjectRepository(UserAddress) private readonly userAddressRepo: Repository<UserAddress>,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  // ─── METHOD 1: Reverse Geocode via Nominatim (Cached 14d in Redis B) ──────
  async reverseGeocode(lat: number, lng: number) {
    const fetchFromNominatim = async () => {
      try {
        const response = await firstValueFrom(
          this.httpService.get('https://nominatim.openstreetmap.org/reverse', {
            params: {
              lat,
              lon: lng,
              format: 'json',
              addressdetails: 1,
            },
            headers: {
              'User-Agent': 'MinMart-App/1.0 (+https://minmart.app)',
            },
            timeout: NOMINATIM_TIMEOUT_MS,
          }),
        );

        const data = response.data;

        return {
          formatted_address: data.display_name,
          division: data.address?.state || null,
          district: data.address?.county || data.address?.city || null,
          area:
            data.address?.suburb ||
            data.address?.neighbourhood ||
            data.address?.village ||
            null,
          city: data.address?.city || data.address?.town || null,
          postal_code: data.address?.postcode || null,
          latitude: lat,
          longitude: lng,
        };
      } catch (error) {
        throw new BadRequestException(
          `Failed to reverse geocode coordinates: ${error.message}`,
        );
      }
    };

    if (!this.cache) {
      return fetchFromNominatim();
    }

    const cached = await this.cache.getOrSet(
      CACHE_KEYS.reverseGeocode(lat, lng),
      CACHE_TTLS.REVERSE_GEOCODE,
      fetchFromNominatim,
    );

    return {
      ...cached,
      latitude: lat,
      longitude: lng,
    };
  }

  // ─── METHOD 2: Haversine Distance (private) ───────────────────────────────
  private calculateDistance(
    lat1: number,
    lng1: number,
    lat2: number,
    lng2: number,
  ): number {
    const R = 6371; // Earth radius in km
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lng2 - lng1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c; // Distance in km
  }

  // ─── METHOD 3: Find Nearest Warehouse ────────────────────────────────────
  async findNearestWarehouse(lat: number, lng: number) {
    const warehouses = await this.warehouseRepo.find({
      where: {
        is_active: true,
        latitude: Not(IsNull()),
      },
    });

    if (!warehouses.length) return null;

    let nearestWarehouse: Warehouse | null = null;
    let minDistance = Infinity;

    for (const warehouse of warehouses) {
      const distance = this.calculateDistance(
        lat,
        lng,
        Number(warehouse.latitude),
        Number(warehouse.longitude),
      );
      if (distance < minDistance) {
        minDistance = distance;
        nearestWarehouse = warehouse;
      }
    }

    if (!nearestWarehouse) return null;

    return {
      warehouse: nearestWarehouse,
      distance_km: Math.round(minDistance * 10) / 10,
    };
  }

  // ─── METHOD 4: Check Serviceability ──────────────────────────────────────
  async checkServiceability(lat: number, lng: number) {
    const result = await this.findNearestWarehouse(lat, lng);

    if (!result) {
      return {
        serviceable: false,
        message: 'No warehouse available in your area',
        warehouse: null,
        estimated_minutes: null,
      };
    }

    const { warehouse, distance_km } = result;
    const radius = Number(warehouse.delivery_radius_km);

    if (distance_km > radius) {
      return {
        serviceable: false,
        message: `Sorry, we do not deliver to your location yet. Nearest warehouse is ${distance_km} km away.`,
        warehouse: {
          id: warehouse.id,
          name: warehouse.name,
          distance_km,
        },
        estimated_minutes: null,
      };
    }

    let estimated_minutes: string;
    if (distance_km <= 3) {
      estimated_minutes = '20-30 minutes';
    } else if (distance_km <= 7) {
      estimated_minutes = '30-45 minutes';
    } else {
      estimated_minutes = '45-60 minutes';
    }

    return {
      serviceable: true,
      message: 'Delivery available to your location',
      warehouse: {
        id: warehouse.id,
        name: warehouse.name,
        distance_km,
      },
      estimated_minutes,
    };
  }
}

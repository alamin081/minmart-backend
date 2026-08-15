import {
  Controller,
  Get,
  Param,
  Req,
  Res,
  NotFoundException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiParam } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Public } from '../common/decorators/public.decorator';
import { StorageBlob } from './entities/storage-blob.entity';

@ApiTags('Storage')
@SkipThrottle()
@Controller('storage')
export class StorageController {
  constructor(
    @InjectRepository(StorageBlob)
    private readonly blobRepo: Repository<StorageBlob>,
  ) {}

  /**
   * Serve raw blob binary for DatabaseStorageProvider-backed assets.
   * Public endpoint (no auth) — used as <img src> target.
   * Immutable caching: objects are keyed by UUID, so the same key always
   * returns the same content.
   */
  @Public()
  @Get('file/{*path}')
  @ApiOperation({ summary: 'Serve raw blob binary (public, for DB-stored assets)' })
  @ApiParam({ name: 'key', description: 'Object key (may contain slashes)', example: 'product/1/abc-123.jpg' })
  async serveBlob(
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // Extract the key from the URL path after '/storage/file/'
    // We can't use @Param('key') because Express decodes %2F→/ before routing,
    // turning a single-segment param into multiple path segments.
    const marker = '/storage/file/';
    const fullPath = req.originalUrl.split('?')[0]; // strip query params
    const markerIndex = fullPath.indexOf(marker);
    const rawKey = markerIndex !== -1 ? fullPath.substring(markerIndex + marker.length) : '';
    const decodedKey = decodeURIComponent(rawKey);
    const blob = await this.blobRepo.findOne({ where: { key: decodedKey } });

    if (!blob) {
      throw new NotFoundException('Blob not found');
    }

    res.set({
      'Content-Type': blob.mime_type || 'application/octet-stream',
      'Content-Length': blob.data.length.toString(),
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
    res.send(blob.data);
  }
}

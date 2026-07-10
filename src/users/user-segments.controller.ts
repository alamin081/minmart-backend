import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { UserSegmentsService } from './user-segments.service';
import { CreateSegmentRequestDto } from './dto/create-segment-request.dto';
import { VerifySegmentDto } from './dto/verify-segment.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';

@Controller('users/segments')
export class UserSegmentsController {
  constructor(private readonly segmentService: UserSegmentsService) {}

  // ─── User Profile Segments ──────────────────────────────────────
  @Post()
  createRequest(
    @CurrentUser('sub') userId: number,
    @Body() dto: CreateSegmentRequestDto,
  ) {
    return this.segmentService.createSegmentRequest(userId, dto);
  }

  @Get('my')
  getMySegments(@CurrentUser('sub') userId: number) {
    return this.segmentService.findUserSegments(userId);
  }

  // ─── Admin Verification Dashboard ────────────────────────────────
  @Get('pending')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  getPendingRequests() {
    return this.segmentService.findPending();
  }

  @Patch(':id/verify')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  verifyRequest(
    @Param('id', ParseIntPipe) segmentId: number,
    @CurrentUser('sub') adminId: number,
    @Body() dto: VerifySegmentDto,
  ) {
    return this.segmentService.verifySegment(segmentId, adminId, dto.approve);
  }
}

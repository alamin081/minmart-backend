import {
  Controller, Get, Post, Patch, Param, Body,
  ParseIntPipe, UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam } from '@nestjs/swagger';
import { UserSegmentsService } from './user-segments.service';
import { CreateSegmentRequestDto } from './dto/create-segment-request.dto';
import { VerifySegmentDto } from './dto/verify-segment.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('User Segments')
@ApiBearerAuth('access-token')
@Controller('users/segments')
export class UserSegmentsController {
  constructor(private readonly segmentService: UserSegmentsService) {}

  // ─── User Profile Segments ──────────────────────────────────────
  @Post()
  @ApiOperation({ summary: 'Request a user segment (e.g., student, senior)' })
  @ApiStandardErrors()
  createRequest(
    @CurrentUser('sub') userId: number,
    @Body() dto: CreateSegmentRequestDto,
  ) {
    return this.segmentService.createSegmentRequest(userId, dto);
  }

  @Get('my')
  @ApiOperation({ summary: 'Get current user\'s segments' })
  @ApiStandardErrors()
  getMySegments(@CurrentUser('sub') userId: number) {
    return this.segmentService.findUserSegments(userId);
  }

  // ─── Admin Verification Dashboard ────────────────────────────────
  @Get('pending')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiOperation({ summary: 'List pending segment requests (Admin/Manager)' })
  @ApiStandardErrors()
  getPendingRequests() {
    return this.segmentService.findPending();
  }

  @Patch(':id/verify')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiOperation({ summary: 'Approve or reject a segment request (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'Segment request ID', example: 1 })
  @ApiStandardErrors()
  verifyRequest(
    @Param('id', ParseIntPipe) segmentId: number,
    @CurrentUser('sub') adminId: number,
    @Body() dto: VerifySegmentDto,
  ) {
    return this.segmentService.verifySegment(segmentId, adminId, dto.approve);
  }
}

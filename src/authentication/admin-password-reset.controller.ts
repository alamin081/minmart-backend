import { Controller, Header, HttpCode, HttpStatus, Param, ParseIntPipe, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AccountRecoveryService } from './account-recovery.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';
import { resolveClientIp } from '../common/http/client-ip';

/** Admin-assisted reset: 10 per 15 minutes per address. */
const ADMIN_RESET_THROTTLE = { default: { limit: 10, ttl: 15 * 60_000 } };

/**
 * B5b — POST /admin/users/:id/reset-password (05 §2.5, GAP-04 interim).
 * SUPER_ADMIN only. The response carries a one-time temporary password,
 * so it is marked no-store: no browser, proxy or CDN may keep a copy.
 */
@ApiTags('Admin')
@ApiBearerAuth('access-token')
@UseGuards(RolesGuard)
@Controller('admin/users')
export class AdminPasswordResetController {
  constructor(private readonly accountRecovery: AccountRecoveryService) {}

  @Post(':id/reset-password')
  @Roles(Role.SUPER_ADMIN)
  @Throttle(ADMIN_RESET_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @ApiOperation({ summary: "Issue a one-time temporary password for another user (super-admin); revokes all of that user's sessions" })
  @ApiStandardErrors()
  async resetPassword(
    @CurrentUser('sub') actorId: number,
    @Param('id', ParseIntPipe) targetId: number,
    @Req() req: Request,
  ) {
    return this.accountRecovery.adminResetPassword(actorId, targetId, resolveClientIp(req));
  }
}

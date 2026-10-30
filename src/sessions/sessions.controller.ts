import {
  Controller,
  Get,
  Delete,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  NotFoundException,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SessionsService } from './sessions.service';
import { SessionRevocationReason } from './session.constants';
import { AdminSessionQueryDto } from './dto/admin-session-query.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';
import { AllowWhilePasswordChangeRequired } from '../common/guards/must-change-password.guard';

@ApiTags('Sessions')
@ApiBearerAuth('access-token')
@UseGuards(RolesGuard)
@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessionsService: SessionsService) {}

  // ─── User Self-Service ────────────────────────────────────────

  @AllowWhilePasswordChangeRequired()
  @Get('my')
  @ApiOperation({ summary: 'List own active sessions' })
  @ApiStandardErrors()
  async getMySessions(@CurrentUser('sub') userId: number, @CurrentUser('sid') sid?: string) {
    const sessions = await this.sessionsService.getActiveSessions(userId);
    // B5: `current` marks the session this request is made from (05 §2.7).
    return { data: sessions.map((s) => ({ ...s, current: !!sid && s.id === sid })) };
  }

  @Delete('my/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke own session by ID' })
  @ApiStandardErrors()
  async revokeMySession(
    @CurrentUser('sub') userId: number,
    @Param('id', new ParseUUIDPipe()) sessionId: string,
  ) {
    // B5 (05 §2.8): ownership is checked inside the UPDATE itself. Someone
    // else's session, an unknown id and an already-revoked one all answer
    // 404 the same way, so a session id cannot be probed.
    const revoked = await this.sessionsService.revokeOwnSession(userId, sessionId, SessionRevocationReason.USER_LOGOUT);
    if (!revoked) {
      throw new NotFoundException('Session not found');
    }
    return { message: 'Session revoked successfully' };
  }

  // ─── Super-Admin ──────────────────────────────────────────────

  @Get('admin')
  @Roles(Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'List all sessions (super-admin)' })
  @ApiStandardErrors()
  async getAllSessions(@Query() query: AdminSessionQueryDto) {
    return this.sessionsService.getAllSessionsAdmin(query);
  }

  @Delete('admin/:id')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke any session (super-admin)' })
  @ApiStandardErrors()
  async revokeAnySession(@Param('id') sessionId: string) {
    await this.sessionsService.revokeSession(sessionId, SessionRevocationReason.ADMIN_REVOKED);
    return { message: 'Session revoked successfully' };
  }

  @Delete('admin/user/:userId')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke ALL sessions of a user (super-admin)' })
  @ApiStandardErrors()
  async revokeAllUserSessions(@Param('userId') userId: number) {
    const count = await this.sessionsService.revokeAllUserSessions(
      userId,
      SessionRevocationReason.ADMIN_REVOKED,
    );
    return { message: `Revoked ${count} session(s) for user ${userId}` };
  }
}

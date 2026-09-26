import {
  Controller,
  Get,
  Delete,
  Param,
  Query,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SessionsService } from './sessions.service';
import { AdminSessionQueryDto } from './dto/admin-session-query.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Sessions')
@ApiBearerAuth('access-token')
@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessionsService: SessionsService) {}

  // ─── User Self-Service ────────────────────────────────────────

  @Get('my')
  @ApiOperation({ summary: 'List own active sessions' })
  @ApiStandardErrors()
  async getMySessions(@CurrentUser('sub') userId: number) {
    const sessions = await this.sessionsService.getActiveSessions(userId);
    return { data: sessions };
  }

  @Delete('my/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke own session by ID' })
  @ApiStandardErrors()
  async revokeMySession(
    @CurrentUser('sub') userId: number,
    @Param('id') sessionId: string,
  ) {
    // Verify the session belongs to this user before revoking
    const sessions = await this.sessionsService.getActiveSessions(userId);
    const owns = sessions.some((s) => s.id === sessionId);
    if (!owns) {
      return { message: 'Session not found or already revoked' };
    }
    await this.sessionsService.revokeSession(sessionId);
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
    await this.sessionsService.revokeSession(sessionId);
    return { message: 'Session revoked successfully' };
  }

  @Delete('admin/user/:userId')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke ALL sessions of a user (super-admin)' })
  @ApiStandardErrors()
  async revokeAllUserSessions(@Param('userId') userId: number) {
    const count = await this.sessionsService.revokeAllUserSessions(userId);
    return { message: `Revoked ${count} session(s) for user ${userId}` };
  }
}

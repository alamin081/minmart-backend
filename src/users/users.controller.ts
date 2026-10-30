import {
  Controller, Get, Patch, Delete, Param, Body, Query,
  ParseIntPipe, UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiQuery } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Role } from '../common/enums/role.enum';
import { UserQueryDto } from './dto/user-query.dto';
import { AccountStatus } from '../common/enums/account-status.enum';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Users')
@ApiBearerAuth('access-token')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  // ─── Own Profile ─────────────────────────────────────────────

  @Get('profile')
  @ApiOperation({ summary: 'Get current user profile' })
  @ApiStandardErrors()
  getProfile(@CurrentUser('sub') userId: number) {
    return this.usersService.getProfile(userId);
  }

  @Patch('profile')
  @ApiOperation({ summary: 'Update current user profile' })
  @ApiStandardErrors()
  updateProfile(
    @CurrentUser('sub') userId: number,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.usersService.updateProfile(userId, dto);
  }

  // ─── Admin: User Management ──────────────────────────────────

  @Get()
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiOperation({ summary: 'List all users (Admin/Manager)' })
  @ApiQuery({ name: 'search', required: false, description: 'Search by name, email, or phone' })
  @ApiQuery({ name: 'role', required: false, enum: Role, description: 'Filter by role' })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: AccountStatus,
    description: 'Filter by account status',
  })
  @ApiStandardErrors()
  findAll(@Query() query: UserQueryDto) {
    return this.usersService.findAll(query);
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Get user by ID (Admin)' })
  @ApiParam({ name: 'id', description: 'User ID', example: 1 })
  @ApiStandardErrors()
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.usersService.findById(id);
  }

  /**
   * MANAGER is included here but not on :id/addresses: order totals are
   * operational data a manager needs, a customer's saved home addresses
   * are not. SUPER_ADMIN reaches both through the RolesGuard bypass.
   */
  @Get(':id/stats')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiOperation({ summary: 'Get a customer order statistics (Admin/Manager)' })
  @ApiParam({ name: 'id', description: 'User ID', example: 1 })
  @ApiStandardErrors()
  getStats(@Param('id', ParseIntPipe) id: number) {
    return this.usersService.getCustomerStats(id);
  }

  /**
   * Admin-side read of a customer's addresses. The self-scoped
   * GET /user-addresses endpoint is a separate route on a separate
   * controller and is deliberately left alone.
   */
  @Get(':id/addresses')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Get a customer saved addresses (Admin)' })
  @ApiParam({ name: 'id', description: 'User ID', example: 1 })
  @ApiStandardErrors()
  getAddresses(@Param('id', ParseIntPipe) id: number) {
    return this.usersService.getCustomerAddresses(id);
  }

  @Patch(':id/status')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Update user account status (Admin)' })
  @ApiParam({ name: 'id', description: 'User ID', example: 1 })
  @ApiStandardErrors()
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserStatusDto,
  ) {
    return this.usersService.updateStatus(id, dto);
  }

  @Patch(':id/role')
  @UseGuards(RolesGuard)
  @Roles(Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'Update user role (Super Admin only)' })
  @ApiParam({ name: 'id', description: 'User ID', example: 1 })
  @ApiStandardErrors()
  updateRole(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserRoleDto,
  ) {
    return this.usersService.updateRole(id, dto);
  }

  @Delete(':id/anonymize')
  @UseGuards(RolesGuard)
  @Roles(Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'Anonymize user data — irreversible GDPR deletion (Super Admin only)' })
  @ApiParam({ name: 'id', description: 'User ID to anonymize', example: 1 })
  @ApiStandardErrors()
  anonymize(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('sub') adminUserId: number,
  ) {
    return this.usersService.anonymizeUser(id, adminUserId);
  }
}

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { User } from './entities/user.entity';
import { UserSegment } from './entities/user-segment.entity';
import { UserSegmentsService } from './user-segments.service';
import { UserSegmentsController } from './user-segments.controller';

@Module({
  imports: [TypeOrmModule.forFeature([User, UserSegment])],
  controllers: [UsersController, UserSegmentsController],
  providers: [UsersService, UserSegmentsService],
  exports: [UsersService, UserSegmentsService],
})
export class UsersModule {}


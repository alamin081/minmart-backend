import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '@nestjs/cache-manager';
import { SessionsService } from './sessions.service';
import { SessionsController } from './sessions.controller';
import { UserSession } from './entities/user-session.entity';
import { HashingProvider } from '../authentication/provider/hashing.provider';
import { BcryptProvider } from '../authentication/provider/bcrypt.provider';
import { TokenBlacklistService } from './token-blacklist.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([UserSession]),
    CacheModule.register({
      ttl: 5 * 60 * 1000, // 5 min default TTL (ms)
      max: 10000,          // max items in cache
    }),
  ],
  controllers: [SessionsController],
  providers: [
    SessionsService,
    TokenBlacklistService,
    {
      provide: HashingProvider,
      useClass: BcryptProvider,
    },
  ],
  exports: [SessionsService, TokenBlacklistService],
})
export class SessionsModule {}

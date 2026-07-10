import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { UserSegment } from './entities/user-segment.entity';
import { User } from './entities/user.entity';
import { CreateSegmentRequestDto } from './dto/create-segment-request.dto';

@Injectable()
export class UserSegmentsService {
  constructor(
    @InjectRepository(UserSegment)
    private readonly segmentRepo: Repository<UserSegment>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  async createSegmentRequest(userId: number, dto: CreateSegmentRequestDto): Promise<UserSegment> {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const normalizedType = dto.segment_type.toUpperCase().trim();

    // Check if segment already exists for this user
    let segment = await this.segmentRepo.findOne({
      where: { user: { id: userId }, segment_type: normalizedType },
    });

    if (segment) {
      if (segment.verified_at) {
        throw new BadRequestException(`You are already verified as a ${normalizedType}`);
      }
      // If it exists but not verified, update document URL and submit again
      segment.document_url = dto.document_url || null;
      segment.verified_at = null;
      segment.verified_by = null;
    } else {
      segment = this.segmentRepo.create({
        user,
        segment_type: normalizedType,
        document_url: dto.document_url || null,
      });
    }

    return this.segmentRepo.save(segment);
  }

  async findUserSegments(userId: number): Promise<UserSegment[]> {
    return this.segmentRepo.find({
      where: { user: { id: userId } },
      relations: ['verified_by'],
    });
  }

  async findPending(): Promise<UserSegment[]> {
    return this.segmentRepo.find({
      where: { verified_at: IsNull() },
      relations: ['user'],
      order: { created_at: 'ASC' },
    });
  }

  async verifySegment(segmentId: number, adminId: number, approve: boolean): Promise<UserSegment | void> {
    const segment = await this.segmentRepo.findOne({
      where: { id: segmentId },
      relations: ['user'],
    });

    if (!segment) {
      throw new NotFoundException('Segment request not found');
    }

    if (!approve) {
      // Reject and delete the request so the user can re-apply with correct documents
      await this.segmentRepo.remove(segment);
      return;
    }

    segment.verified_at = new Date();
    segment.verified_by = { id: adminId } as User;

    return this.segmentRepo.save(segment);
  }

  async isUserVerifiedInSegment(userId: number, segmentType: string): Promise<boolean> {
    const count = await this.segmentRepo.count({
      where: {
        user: { id: userId },
        segment_type: segmentType.toUpperCase().trim(),
      },
    });
    // Check if any exists and is verified (TypeORM count returns all, we should check verified_at)
    if (count === 0) return false;

    const segment = await this.segmentRepo.findOne({
      where: {
        user: { id: userId },
        segment_type: segmentType.toUpperCase().trim(),
      },
    });

    return !!segment && segment.verified_at !== null;
  }
}

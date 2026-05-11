import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserAddress } from './entities/user-address.entity';

@Injectable()
export class UserAddressesService {
  constructor(@InjectRepository(UserAddress) private readonly repo: Repository<UserAddress>) {}

  async create(userId: number, dto: Partial<UserAddress>): Promise<UserAddress> {
    if (dto.is_default) {
      await this.repo.update({ user: { id: userId } as any }, { is_default: false });
    }
    return this.repo.save(this.repo.create({ ...dto, user: { id: userId } as any }));
  }

  async findByUser(userId: number): Promise<UserAddress[]> {
    return this.repo.find({ where: { user: { id: userId } }, order: { is_default: 'DESC', created_at: 'DESC' } });
  }

  async update(id: number, userId: number, dto: Partial<UserAddress>): Promise<UserAddress> {
    const addr = await this.repo.findOne({ where: { id, user: { id: userId } } });
    if (!addr) throw new NotFoundException('Address not found');
    if (dto.is_default) {
      await this.repo.update({ user: { id: userId } as any }, { is_default: false });
    }
    Object.assign(addr, dto);
    return this.repo.save(addr);
  }

  async remove(id: number, userId: number): Promise<void> {
    const result = await this.repo.delete({ id, user: { id: userId } as any });
    if (result.affected === 0) throw new NotFoundException('Address not found');
  }

  async setDefault(id: number, userId: number): Promise<UserAddress> {
    await this.repo.update({ user: { id: userId } as any }, { is_default: false });
    const addr = await this.repo.findOne({ where: { id, user: { id: userId } } });
    if (!addr) throw new NotFoundException('Address not found');
    addr.is_default = true;
    return this.repo.save(addr);
  }
}

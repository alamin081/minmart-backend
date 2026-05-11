import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Setting } from './entities/setting.entity';

@Injectable()
export class SettingsService {
  constructor(@InjectRepository(Setting) private readonly repo: Repository<Setting>) {}

  async findAll(): Promise<Setting[]> {
    return this.repo.find({ order: { key: 'ASC' } });
  }

  async get(key: string): Promise<any> {
    const setting = await this.repo.findOne({ where: { key } });
    if (!setting) return null;
    switch (setting.type) {
      case 'number': return Number(setting.value);
      case 'boolean': return setting.value === 'true';
      case 'json': return JSON.parse(setting.value);
      default: return setting.value;
    }
  }

  async set(key: string, value: any, type?: string, description?: string): Promise<Setting> {
    let setting = await this.repo.findOne({ where: { key } });
    const strValue = typeof value === 'object' ? JSON.stringify(value) : String(value);
    if (setting) {
      setting.value = strValue;
      if (type) setting.type = type;
      if (description) setting.description = description;
    } else {
      setting = this.repo.create({ key, value: strValue, type: type || 'string', description });
    }
    return this.repo.save(setting);
  }

  async bulkUpdate(updates: { key: string; value: any }[]): Promise<Setting[]> {
    const results: Setting[] = [];
    for (const u of updates) {
      results.push(await this.set(u.key, u.value));
    }
    return results;
  }
}

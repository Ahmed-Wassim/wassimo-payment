import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { Repository } from 'typeorm';
import { APP_CONFIG } from '../../../config/config.module.ts';
import type { AppConfig } from '../../../config/configuration.ts';
import { User } from '../entities/user.entity.ts';

@Injectable()
export class SuperAdminUserSeeder {
  private readonly logger = new Logger(SuperAdminUserSeeder.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @Inject(APP_CONFIG)
    private readonly cfg: AppConfig,
  ) {}

  async seed() {
    this.logger.log('Seeding platform admin...');

    const { email: configuredEmail, password: configuredPassword } =
      this.cfg.superadmin;
    if (this.cfg.app.env === 'prod' && (!configuredEmail || !configuredPassword)) {
      throw new Error(
        'SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD are required when ENV=prod',
      );
    }

    const email = configuredEmail ?? 'superadmin@wassimo.local';
    const password = configuredPassword ?? 'password';

    const user = await this.userRepo.findOneBy({ email });
    if (!user) {
      const passwordHash = await bcrypt.hash(password, 10);
      await this.userRepo.save(
        this.userRepo.create({
          email,
          passwordHash,
          isSuperAdmin: true,
        }),
      );
    }

    this.logger.log('Platform admin seeding completed');
  }
}

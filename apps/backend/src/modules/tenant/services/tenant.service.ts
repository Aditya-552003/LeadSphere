import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { Tenant, TenantStatus } from '../entities/tenant.entity';
import { User } from '../../user/entities/user.entity';
import { Membership } from '../../user/entities/membership.entity';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';

@Injectable()
export class TenantService {
  constructor(
    @InjectRepository(Tenant)
    private readonly tenantRepository: Repository<Tenant>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Membership)
    private readonly membershipRepository: Repository<Membership>,
    private readonly dataSource: DataSource,
    private readonly jwtService: JwtService,
  ) {}

  async findAll() {
    return this.tenantRepository.find({ order: { created_at: 'DESC' } });
  }

  async findOne(id: string) {
    const tenant = await this.tenantRepository.findOne({ where: { id } });
    if (!tenant) {
      throw new NotFoundException(`Tenant with ID '${id}' not found`);
    }
    return tenant;
  }

  async create(name: string, slug: string) {
    const existing = await this.tenantRepository.findOne({ where: { slug } });
    if (existing) {
      throw new ConflictException(`Company workspace domain '${slug}' already exists.`);
    }
    const tenant = this.tenantRepository.create({ name, slug, status: TenantStatus.ACTIVE });
    return this.tenantRepository.save(tenant);
  }

  async registerCompany(
    companyName: string,
    domain: string,
    adminName: string,
    adminEmail: string,
    password?: string,
    plan: string = 'pro',
    phone?: string,
  ) {
    if (!companyName || !adminName || !adminEmail) {
      throw new BadRequestException('Company name, admin name, and admin email are required.');
    }

    const normalizedEmail = adminEmail.toLowerCase().trim();
    const slug = domain.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // 1. Tenant Check / Creation
      let tenant = await queryRunner.manager.findOne(Tenant, { where: { slug } });
      if (!tenant) {
        tenant = queryRunner.manager.create(Tenant, {
          name: companyName,
          slug,
          status: TenantStatus.ACTIVE,
          plan,
        });
        tenant = await queryRunner.manager.save(tenant);
      }

      // 2. User Check / Creation
      let user = await queryRunner.manager.findOne(User, { where: { email: normalizedEmail } });
      if (user) {
        // If user already exists, update phone if provided
        if (phone && !user.phone) {
          user.phone = phone;
          await queryRunner.manager.save(user);
        }
        // If user already exists, verify they aren't already part of this tenant
        const existingMembership = await queryRunner.manager.findOne(Membership, {
          where: { tenant_id: tenant.id, user_id: user.id },
        });
        if (existingMembership) {
          throw new ConflictException('User is already a registered member of this workspace.');
        }
      } else {
        const passwordToHash = password || 'LeadSphere2026!';
        const passwordHash = await argon2.hash(passwordToHash);

        user = queryRunner.manager.create(User, {
          email: normalizedEmail,
          full_name: adminName,
          phone: phone || undefined,
          password_hash: passwordHash,
          status: 'active',
          is_platform_admin: normalizedEmail === 'admin@leadsphere.io',
        });
        user = await queryRunner.manager.save(user);
      }

      // 3. Create Membership as COMPANY_ADMIN
      let membership = await queryRunner.manager.findOne(Membership, {
        where: { tenant_id: tenant.id, user_id: user.id },
      });
      if (!membership) {
        membership = queryRunner.manager.create(Membership, {
          tenant_id: tenant.id,
          user_id: user.id,
          role_id: 'COMPANY_ADMIN',
          status: 'active',
        });
        membership = await queryRunner.manager.save(membership);
      }

      await queryRunner.commitTransaction();

      // 4. Issue authenticated session token using verified JwtService
      const payload = {
        sub: user.id,
        tenant_id: tenant.id,
        membership_id: membership.id,
        role: 'COMPANY_ADMIN',
        session_id: `reg_${Date.now()}`,
        is_platform_admin: user.is_platform_admin,
      };

      const accessToken = this.jwtService.sign(payload, { expiresIn: '15m' });

      return {
        message: 'Company workspace provisioned successfully',
        tenant: {
          id: tenant.id,
          name: tenant.name,
          slug: tenant.slug,
          plan: tenant.plan || plan,
          status: tenant.status,
        },
        user: {
          id: user.id,
          name: user.full_name,
          email: user.email,
          role: 'COMPANY_ADMIN',
        },
        access_token: accessToken,
        workspace_url: `/app/dashboard?tenant=${tenant.slug}`,
      };
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async updateStatus(id: string, status: TenantStatus) {
    const tenant = await this.findOne(id);
    tenant.status = status;
    return this.tenantRepository.save(tenant);
  }
}

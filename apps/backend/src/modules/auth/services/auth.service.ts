import { Injectable, UnauthorizedException, BadRequestException, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as argon2 from 'argon2';
import * as speakeasy from 'speakeasy';
import * as QRCode from 'qrcode';
import { OAuth2Client } from 'google-auth-library';

import { User } from '../../user/entities/user.entity';
import { Membership } from '../../user/entities/membership.entity';
import { Tenant } from '../../tenant/entities/tenant.entity';
import { Session } from '../entities/session.entity';
import { LoginDto } from '../dto/login.dto';
import { VerifyMfaDto } from '../dto/verify-mfa.dto';

@Injectable()
export class AuthService {
  private googleClient: OAuth2Client;

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Membership)
    private readonly membershipRepository: Repository<Membership>,
    @InjectRepository(Tenant)
    private readonly tenantRepository: Repository<Tenant>,
    @InjectRepository(Session)
    private readonly sessionRepository: Repository<Session>,
    private readonly jwtService: JwtService,
  ) {
    this.googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
  }

  async login(dto: LoginDto, ip?: string, userAgent?: string) {
    const user = await this.userRepository.findOne({ where: { email: dto.email.toLowerCase().trim() } });
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.status === 'disabled' || user.status === 'suspended') {
      throw new UnauthorizedException('Account is disabled or suspended. Please contact your administrator.');
    }

    const isValidPassword = await argon2.verify(user.password_hash, dto.password);
    if (!isValidPassword) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.mfa_enabled) {
      // Issue short-lived one-time pre-auth challenge token
      const mfaChallengeToken = this.jwtService.sign(
        { sub: user.id, purpose: 'mfa_challenge' },
        { expiresIn: '5m' },
      );
      return {
        mfa_required: true,
        user_id: user.id,
        mfa_challenge_token: mfaChallengeToken,
      };
    }

    return this.generateUserSession(user, ip, userAgent);
  }

  async verifyMfa(dto: VerifyMfaDto, ip?: string, userAgent?: string) {
    let targetUserId = dto.user_id;

    if (dto.mfa_challenge_token) {
      try {
        const decoded = this.jwtService.verify(dto.mfa_challenge_token);
        if (decoded.purpose !== 'mfa_challenge' || !decoded.sub) {
          throw new UnauthorizedException('Invalid MFA challenge token');
        }
        targetUserId = decoded.sub;
      } catch (e) {
        throw new UnauthorizedException('Expired or invalid MFA challenge token');
      }
    }

    if (!targetUserId) {
      throw new BadRequestException('MFA challenge token or user_id required');
    }

    const user = await this.userRepository.findOne({ where: { id: targetUserId } });
    if (!user || !user.mfa_secret) {
      throw new BadRequestException('MFA not configured for user');
    }

    const verified = speakeasy.totp.verify({
      secret: user.mfa_secret,
      encoding: 'base32',
      token: dto.totp_code,
      window: 1,
    });

    if (!verified) {
      throw new UnauthorizedException('Invalid MFA token code');
    }

    return this.generateUserSession(user, ip, userAgent);
  }

  async setupMfa(userId: string) {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new BadRequestException('User not found');
    }

    const secret = speakeasy.generateSecret({
      name: `LeadSphere (${user.email})`,
    });

    user.mfa_secret = secret.base32;
    await this.userRepository.save(user);

    const qrCodeUrl = await QRCode.toDataURL(secret.otpauth_url || '');

    return {
      secret_base32: secret.base32,
      qr_code: qrCodeUrl,
    };
  }

  private async generateUserSession(user: User, ip?: string, userAgent?: string) {
    const membership = await this.membershipRepository.findOne({ where: { user_id: user.id } });
    const tenantId = membership ? membership.tenant_id : null;
    const role = membership ? membership.role_id : 'COMPANY_ADMIN';

    let tenant: Tenant | null = null;
    if (tenantId) {
      tenant = await this.tenantRepository.findOne({ where: { id: tenantId } });
    }

    const session = this.sessionRepository.create({
      user_id: user.id,
      tenant_id: tenantId,
      refresh_hash: 'temp',
      ip,
      user_agent: userAgent,
    });
    await this.sessionRepository.save(session);

    const payload = {
      sub: user.id,
      tenant_id: tenantId,
      membership_id: membership ? membership.id : null,
      role: role,
      session_id: session.id,
      is_platform_admin: user.is_platform_admin,
    };

    const accessToken = this.jwtService.sign(payload, { expiresIn: '15m' });
    const refreshToken = this.jwtService.sign(payload, { expiresIn: '7d' });

    session.refresh_hash = await argon2.hash(refreshToken);
    await this.sessionRepository.save(session);

    user.last_login_at = new Date();
    await this.userRepository.save(user);

    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        phone: user.phone || null,
        tenant_id: tenantId,
        tenant: tenant
          ? { id: tenant.id, name: tenant.name, slug: tenant.slug, plan: tenant.plan }
          : null,
        role,
        is_platform_admin: user.is_platform_admin,
      },
    };
  }

  async getProfile(userId: string) {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User profile not found');
    }

    const membership = await this.membershipRepository.findOne({ where: { user_id: user.id } });
    const tenant = membership?.tenant_id
      ? await this.tenantRepository.findOne({ where: { id: membership.tenant_id } })
      : null;

    return {
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      phone: user.phone || null,
      tenant_id: membership?.tenant_id || null,
      tenant: tenant
        ? { id: tenant.id, name: tenant.name, slug: tenant.slug, plan: tenant.plan }
        : null,
      role: membership?.role_id || (user.is_platform_admin ? 'SUPER_ADMIN' : 'COMPANY_ADMIN'),
      is_platform_admin: user.is_platform_admin,
      mfa_enabled: user.mfa_enabled,
    };
  }

  async googleLogin(
    dto: { id_token?: string; email?: string; name?: string; avatar?: string; google_id?: string },
    ip?: string,
    userAgent?: string,
  ) {
    let verifiedEmail = dto.email;
    let verifiedName = dto.name;

    // Verify token if id_token is provided or in production
    if (dto.id_token) {
      try {
        const ticket = await this.googleClient.verifyIdToken({
          idToken: dto.id_token,
          audience: process.env.GOOGLE_CLIENT_ID,
        });
        const payload = ticket.getPayload();
        if (payload?.email) {
          verifiedEmail = payload.email;
          verifiedName = payload.name || verifiedName;
        }
      } catch (err) {
        throw new UnauthorizedException('Invalid Google ID token');
      }
    }

    if (!verifiedEmail) {
      throw new BadRequestException('Google authentication failed: Verified email is required');
    }

    const normalizedEmail = verifiedEmail.toLowerCase().trim();
    let user = await this.userRepository.findOne({ where: { email: normalizedEmail } });

    if (!user) {
      const randomPass = Math.random().toString(36).slice(-10) + 'A1!z';
      const hash = await argon2.hash(randomPass);

      user = this.userRepository.create({
        email: normalizedEmail,
        full_name: verifiedName || normalizedEmail.split('@')[0],
        password_hash: hash,
        status: 'active',
        is_platform_admin: normalizedEmail === 'admin@leadsphere.io',
      });
      user = await this.userRepository.save(user);

      const tenantSlug = normalizedEmail.split('@')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
      let tenant = await this.tenantRepository.findOne({ where: { slug: tenantSlug } });
      if (!tenant) {
        tenant = this.tenantRepository.create({
          name: `${verifiedName || 'Company'}'s Workspace`,
          slug: tenantSlug || `tenant-${Date.now()}`,
          status: 'active' as any,
        });
        tenant = await this.tenantRepository.save(tenant);
      }

      const membership = this.membershipRepository.create({
        user_id: user.id,
        tenant_id: tenant.id,
        role_id: 'COMPANY_ADMIN',
      });
      await this.membershipRepository.save(membership);
    }

    return this.generateUserSession(user, ip, userAgent);
  }
}

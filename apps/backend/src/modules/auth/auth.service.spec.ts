import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './services/auth.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { User } from '../user/entities/user.entity';
import { Membership } from '../user/entities/membership.entity';
import { Tenant } from '../tenant/entities/tenant.entity';
import { Session } from './entities/session.entity';
import { JwtService } from '@nestjs/jwt';
import { UnauthorizedException } from '@nestjs/common';
import * as argon2 from 'argon2';

describe('AuthService', () => {
  let authService: AuthService;
  let userRepository: any;
  let jwtService: any;

  beforeEach(async () => {
    userRepository = {
      findOne: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
    };

    jwtService = {
      sign: jest.fn().mockReturnValue('mock_jwt_token'),
      verify: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: getRepositoryToken(User),
          useValue: userRepository,
        },
        {
          provide: getRepositoryToken(Membership),
          useValue: { findOne: jest.fn().mockResolvedValue(null), create: jest.fn(), save: jest.fn() },
        },
        {
          provide: getRepositoryToken(Tenant),
          useValue: { findOne: jest.fn().mockResolvedValue(null), create: jest.fn(), save: jest.fn() },
        },
        {
          provide: getRepositoryToken(Session),
          useValue: { create: jest.fn().mockReturnValue({ id: 's1' }), save: jest.fn() },
        },
        {
          provide: JwtService,
          useValue: jwtService,
        },
      ],
    }).compile();

    authService = module.get<AuthService>(AuthService);
  });

  it('should reject login with non-existent user', async () => {
    userRepository.findOne.mockResolvedValue(null);
    await expect(authService.login({ email: 'unknown@test.com', password: 'Password123!' }))
      .rejects.toThrow(UnauthorizedException);
  });

  it('should reject login with invalid password', async () => {
    const passwordHash = await argon2.hash('CorrectPassword123!');
    userRepository.findOne.mockResolvedValue({
      id: 'u1',
      email: 'user@test.com',
      password_hash: passwordHash,
      status: 'active',
      mfa_enabled: false,
    });

    await expect(authService.login({ email: 'user@test.com', password: 'WrongPassword' }))
      .rejects.toThrow(UnauthorizedException);
  });

  it('should authenticate user and return access token on valid credentials', async () => {
    const passwordHash = await argon2.hash('CorrectPassword123!');
    userRepository.findOne.mockResolvedValue({
      id: 'u1',
      email: 'user@test.com',
      password_hash: passwordHash,
      status: 'active',
      mfa_enabled: false,
      is_platform_admin: false,
    });

    const result = await authService.login({ email: 'user@test.com', password: 'CorrectPassword123!' });
    expect(result).toHaveProperty('access_token');
    expect((result as any).access_token).toBe('mock_jwt_token');
  });
});

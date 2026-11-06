import { Test, TestingModule } from '@nestjs/testing';
import { LeadService } from './services/lead.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Lead } from './entities/lead.entity';
import { CustomField } from './entities/custom-field.entity';
import { Tag } from './entities/tag.entity';
import { LeadTag } from './entities/lead-tag.entity';
import { LeadNote } from './entities/lead-note.entity';
import { LeadActivity } from './entities/lead-activity.entity';
import { AuditService } from '../audit/services/audit.service';
import { NotFoundException } from '@nestjs/common';

describe('LeadService - Tenant Isolation', () => {
  let leadService: LeadService;
  let leadRepository: any;

  beforeEach(async () => {
    leadRepository = {
      findOne: jest.fn(),
      createQueryBuilder: jest.fn(),
      count: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeadService,
        {
          provide: getRepositoryToken(Lead),
          useValue: leadRepository,
        },
        {
          provide: getRepositoryToken(CustomField),
          useValue: {},
        },
        {
          provide: getRepositoryToken(Tag),
          useValue: {},
        },
        {
          provide: getRepositoryToken(LeadTag),
          useValue: {},
        },
        {
          provide: getRepositoryToken(LeadNote),
          useValue: {},
        },
        {
          provide: getRepositoryToken(LeadActivity),
          useValue: {},
        },
        {
          provide: AuditService,
          useValue: { log: jest.fn() },
        },
      ],
    }).compile();

    leadService = module.get<LeadService>(LeadService);
  });

  it('should prevent cross-tenant lead access by filtering with tenantId', async () => {
    // When tenant A requests lead belonging to tenant B, repository returns null
    leadRepository.findOne.mockResolvedValue(null);

    await expect(leadService.findOne('tenant_A', 'lead_belonging_to_tenant_B'))
      .rejects.toThrow(NotFoundException);

    expect(leadRepository.findOne).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant_A',
        id: 'lead_belonging_to_tenant_B',
        deleted_at: null,
      },
    });
  });
});

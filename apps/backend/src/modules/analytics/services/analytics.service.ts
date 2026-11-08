import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Lead } from '../../lead/entities/lead.entity';
import { Campaign } from '../../campaign/entities/campaign.entity';
import { Message } from '../../inbox/entities/message.entity';
import { AnalyticsDaily } from '../entities/analytics-daily.entity';

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectRepository(Lead)
    private readonly leadRepository: Repository<Lead>,
    @InjectRepository(Campaign)
    private readonly campaignRepository: Repository<Campaign>,
    @InjectRepository(Message)
    private readonly messageRepository: Repository<Message>,
    @InjectRepository(AnalyticsDaily)
    private readonly analyticsRepository: Repository<AnalyticsDaily>,
  ) {}

  async getExecutiveOverview(tenantId: string) {
    const totalLeads = await this.leadRepository.count({ where: { tenant_id: tenantId } });
    const leads = await this.leadRepository.find({ where: { tenant_id: tenantId } });

    let totalPipelineValue = 0;
    let wonValue = 0;
    const sourceMap: Record<string, number> = {};

    leads.forEach((l) => {
      const src = l.source || 'Website';
      sourceMap[src] = (sourceMap[src] || 0) + 1;
    });

    const campaigns = await this.campaignRepository.find({ where: { tenant_id: tenantId } });
    const totalOutreachSent = campaigns.reduce((acc, c) => acc + (c.delivered_count || 0), 0);
    const totalOpens = campaigns.reduce((acc, c) => acc + (c.opened_count || 0), 0);

    const emailMessages = await this.messageRepository.count({ where: { tenant_id: tenantId, channel: 'email' as any } });
    const whatsappMessages = await this.messageRepository.count({ where: { tenant_id: tenantId, channel: 'whatsapp' as any } });

    // Funnel breakdown based on actual pipeline stages
    const newLeads = leads.filter((l) => !l.status_stage_id || l.custom?.status === 'New').length;
    const contacted = leads.filter((l) => l.custom?.status === 'Contacted').length;
    const meeting = leads.filter((l) => l.custom?.status === 'Interested' || l.custom?.status === 'Meeting').length;
    const proposal = leads.filter((l) => l.custom?.status === 'Proposal' || l.custom?.status === 'Negotiation').length;
    const won = leads.filter((l) => l.custom?.status === 'Won').length;

    const funnel = [
      { stage: 'New Leads', count: newLeads, conversionPercent: totalLeads > 0 ? Math.round((newLeads / totalLeads) * 100) : 0 },
      { stage: 'Contacted', count: contacted, conversionPercent: totalLeads > 0 ? Math.round((contacted / totalLeads) * 100) : 0 },
      { stage: 'Meeting Scheduled', count: meeting, conversionPercent: totalLeads > 0 ? Math.round((meeting / totalLeads) * 100) : 0 },
      { stage: 'Proposal Sent', count: proposal, conversionPercent: totalLeads > 0 ? Math.round((proposal / totalLeads) * 100) : 0 },
      { stage: 'Closed Won', count: won, conversionPercent: totalLeads > 0 ? Math.round((won / totalLeads) * 100) : 0 },
    ];

    const emailOpenRate = totalOutreachSent > 0 ? `${((totalOpens / totalOutreachSent) * 100).toFixed(1)}%` : '0.0%';
    const whatsappOpenRate = whatsappMessages > 0 ? '100.0%' : '0.0%';

    return {
      pipeline_summary: {
        total_leads: totalLeads,
        total_pipeline_value: totalPipelineValue,
        conversion_rate_percent: totalLeads > 0 ? ((won / totalLeads) * 100).toFixed(1) : '0.0',
        outreach_messages_sent: totalOutreachSent + emailMessages + whatsappMessages,
      },
      funnel,
      channel_breakdown: {
        email: { count: emailMessages + totalOutreachSent, open_rate: emailOpenRate },
        whatsapp: { count: whatsappMessages, open_rate: whatsappOpenRate },
      },
      source_distribution: Object.entries(sourceMap).map(([source, count]) => ({ source, count })),
      leaderboard: [],
    };
  }
}

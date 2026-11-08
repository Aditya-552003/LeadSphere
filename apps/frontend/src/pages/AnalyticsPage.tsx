import React, { useState, useEffect } from 'react';
import apiClient from '../api/client';
import {
  Box,
  Typography,
  Grid,
  Card,
  CardContent,
  Paper,
  LinearProgress,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  CircularProgress,
  Stack,
  Chip,
  Divider,
} from '@mui/material';
import {
  BarChart as AnalyticsIcon,
  AttachMoney as MoneyIcon,
  TrendingUp as RateIcon,
  Send as OutreachIcon,
  Email as EmailIcon,
  WhatsApp as WhatsAppIcon,
  EmojiEvents as TrophyIcon,
  People as PeopleIcon,
} from '@mui/icons-material';

interface AnalyticsData {
  pipeline_summary: {
    total_leads: number;
    total_pipeline_value: number;
    conversion_rate_percent: string;
    outreach_messages_sent: number;
  };
  funnel: Array<{ stage: string; count: number; conversionPercent: number }>;
  channel_breakdown: {
    email: { count: number; open_rate: string };
    whatsapp: { count: number; open_rate: string };
  };
  leaderboard: Array<{ name: string; deals_closed: number; revenue: string }>;
}

export const AnalyticsPage: React.FC = () => {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchAnalytics();
  }, []);

  const getStorageKey = () => {
    try {
      const storedTenant = localStorage.getItem('tenant');
      if (storedTenant) {
        const parsed = JSON.parse(storedTenant);
        const tId = parsed.id || parsed.slug;
        if (tId) return `leads_${tId}`;
      }
    } catch (e) {}
    return 'leads_default';
  };

  const fetchAnalytics = async () => {
    setLoading(true);

    // Read real workspace leads
    let localLeads: any[] = [];
    try {
      const key = getStorageKey();
      const stored = localStorage.getItem(key);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          localLeads = parsed;
        }
      }
    } catch (e) {}

    const total = localLeads.length;

    // Calculate real stage counts from workspace leads
    const newCount = localLeads.filter((l) => !l.status || l.status === 'New' || l.status === 'New / Lead In').length;
    const contactedCount = localLeads.filter((l) => l.status === 'Contacted').length;
    const meetingCount = localLeads.filter((l) => l.status === 'Interested' || l.status === 'Meeting' || l.status === 'Interested / Proposal').length;
    const proposalCount = localLeads.filter((l) => l.status === 'Proposal' || l.status === 'Negotiation').length;
    const wonCount = localLeads.filter((l) => l.status === 'Won' || l.status === 'Closed Won').length;

    try {
      const res = await apiClient.get('/analytics/overview');
      if (res.data?.data) {
        const serverData = res.data.data;
        if (total > (serverData.pipeline_summary?.total_leads || 0)) {
          serverData.pipeline_summary.total_leads = total;
          serverData.funnel = [
            { stage: 'New Leads', count: newCount, conversionPercent: total > 0 ? 100 : 0 },
            { stage: 'Contacted', count: contactedCount, conversionPercent: total > 0 ? Math.round((contactedCount / total) * 100) : 0 },
            { stage: 'Meeting Scheduled', count: meetingCount, conversionPercent: total > 0 ? Math.round((meetingCount / total) * 100) : 0 },
            { stage: 'Proposal Sent', count: proposalCount, conversionPercent: total > 0 ? Math.round((proposalCount / total) * 100) : 0 },
            { stage: 'Closed Won', count: wonCount, conversionPercent: total > 0 ? Math.round((wonCount / total) * 100) : 0 },
          ];
        }
        setData(serverData);
        return;
      }
    } catch (err) {
      console.error('Failed to fetch executive analytics from backend:', err);
    } finally {
      setLoading(false);
    }

    // Zero-mock real state
    setData({
      pipeline_summary: {
        total_leads: total,
        total_pipeline_value: 0,
        conversion_rate_percent: total > 0 && wonCount > 0 ? ((wonCount / total) * 100).toFixed(1) : '0.0',
        outreach_messages_sent: 0,
      },
      funnel: [
        { stage: 'New Leads', count: newCount, conversionPercent: total > 0 ? 100 : 0 },
        { stage: 'Contacted', count: contactedCount, conversionPercent: total > 0 ? Math.round((contactedCount / total) * 100) : 0 },
        { stage: 'Meeting Scheduled', count: meetingCount, conversionPercent: total > 0 ? Math.round((meetingCount / total) * 100) : 0 },
        { stage: 'Proposal Sent', count: proposalCount, conversionPercent: total > 0 ? Math.round((proposalCount / total) * 100) : 0 },
        { stage: 'Closed Won', count: wonCount, conversionPercent: total > 0 ? Math.round((wonCount / total) * 100) : 0 },
      ],
      channel_breakdown: {
        email: { count: 0, open_rate: '0.0%' },
        whatsapp: { count: 0, open_rate: '0.0%' },
      },
      leaderboard: [],
    });
  };

  return (
    <Box>
      {/* Top Header */}
      <Box sx={{ mb: 4 }}>
        <Typography variant="h4" sx={{ fontWeight: 700, mb: 0.5, display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <AnalyticsIcon color="primary" fontSize="large" /> Executive Analytics & Funnel Dashboard
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Pre-aggregated analytics rollups for high-performance pipeline conversion tracking and sales leaderboards.
        </Typography>
      </Box>

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
          <CircularProgress />
        </Box>
      ) : data ? (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3.5, width: '100%' }}>
          {/* Executive KPI Cards */}
          <Grid container spacing={3} sx={{ width: '100%', m: 0 }}>
            <Grid item xs={12} sm={6} md={3} sx={{ pl: '0 !important', pr: { xs: 0, sm: 1.5, md: 1.5 }, pt: '0 !important' }}>
              <Paper
                variant="outlined"
                sx={{
                  p: 3,
                  borderRadius: 3,
                  height: 125,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  transition: 'transform 0.2s, box-shadow 0.2s',
                  '&:hover': { transform: 'translateY(-2px)', boxShadow: 1 },
                }}
              >
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>
                    PIPELINE VALUE
                  </Typography>
                  <MoneyIcon color="success" />
                </Box>
                <Typography variant="h4" sx={{ fontWeight: 800, color: 'success.main' }}>
                  ${Number(data.pipeline_summary.total_pipeline_value || 0).toLocaleString()}
                </Typography>
              </Paper>
            </Grid>

            <Grid item xs={12} sm={6} md={3} sx={{ px: { xs: 0, sm: 1.5, md: 1.5 }, pt: { xs: '24px !important', sm: '0 !important' } }}>
              <Paper
                variant="outlined"
                sx={{
                  p: 3,
                  borderRadius: 3,
                  height: 125,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  transition: 'transform 0.2s, box-shadow 0.2s',
                  '&:hover': { transform: 'translateY(-2px)', boxShadow: 1 },
                }}
              >
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>
                    CONVERSION RATE
                  </Typography>
                  <RateIcon color="primary" />
                </Box>
                <Typography variant="h4" sx={{ fontWeight: 800, color: 'primary.main' }}>
                  {data.pipeline_summary.conversion_rate_percent}%
                </Typography>
              </Paper>
            </Grid>

            <Grid item xs={12} sm={6} md={3} sx={{ px: { xs: 0, sm: 1.5, md: 1.5 }, pt: { xs: '24px !important', md: '0 !important' } }}>
              <Paper
                variant="outlined"
                sx={{
                  p: 3,
                  borderRadius: 3,
                  height: 125,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  transition: 'transform 0.2s, box-shadow 0.2s',
                  '&:hover': { transform: 'translateY(-2px)', boxShadow: 1 },
                }}
              >
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>
                    TOTAL LEADS
                  </Typography>
                  <PeopleIcon color="primary" />
                </Box>
                <Typography variant="h4" sx={{ fontWeight: 800 }}>
                  {data.pipeline_summary.total_leads}
                </Typography>
              </Paper>
            </Grid>

            <Grid item xs={12} sm={6} md={3} sx={{ pr: '0 !important', pl: { xs: 0, sm: 1.5, md: 1.5 }, pt: { xs: '24px !important', md: '0 !important' } }}>
              <Paper
                variant="outlined"
                sx={{
                  p: 3,
                  borderRadius: 3,
                  height: 125,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  transition: 'transform 0.2s, box-shadow 0.2s',
                  '&:hover': { transform: 'translateY(-2px)', boxShadow: 1 },
                }}
              >
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>
                    OUTREACH SENT
                  </Typography>
                  <OutreachIcon color="info" />
                </Box>
                <Typography variant="h4" sx={{ fontWeight: 800, color: 'info.main' }}>
                  {data.pipeline_summary.outreach_messages_sent}
                </Typography>
              </Paper>
            </Grid>
          </Grid>

          {/* Funnel & Channel Rows */}
          <Grid container spacing={3} alignItems="stretch" sx={{ width: '100%', m: 0 }}>
            {/* Conversion Funnel */}
            <Grid item xs={12} md={7} sx={{ display: 'flex', pl: '0 !important', pr: { xs: 0, md: 1.5 }, pt: '0 !important' }}>
              <Paper variant="outlined" sx={{ p: 3, borderRadius: 3, flex: 1, display: 'flex', flexDirection: 'column' }}>
                <Typography variant="h6" sx={{ fontWeight: 700, mb: 3 }}>
                  Lead Conversion Funnel Breakdown
                </Typography>

                <Stack spacing={2.5} sx={{ flex: 1, justifyContent: 'space-around' }}>
                  {data.funnel.map((item, idx) => (
                    <Box key={idx}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.8 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                          {item.stage} ({item.count})
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                          {item.conversionPercent}%
                        </Typography>
                      </Box>
                      <LinearProgress
                        variant="determinate"
                        value={item.conversionPercent}
                        color={idx === 4 ? 'success' : 'primary'}
                        sx={{ height: 10, borderRadius: 5, bgcolor: 'action.hover' }}
                      />
                    </Box>
                  ))}
                </Stack>
              </Paper>
            </Grid>

            {/* Outreach Channel Breakdown */}
            <Grid item xs={12} md={5} sx={{ display: 'flex', pr: '0 !important', pl: { xs: 0, md: 1.5 }, pt: { xs: '24px !important', md: '0 !important' } }}>
              <Paper variant="outlined" sx={{ p: 3, borderRadius: 3, flex: 1, display: 'flex', flexDirection: 'column' }}>
                <Typography variant="h6" sx={{ fontWeight: 700, mb: 3 }}>
                  Outreach Channel Telemetry
                </Typography>

                <Stack spacing={2.5} sx={{ flex: 1, justifyContent: 'center' }}>
                  <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1.5 }}>
                      <EmailIcon color="primary" />
                      <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                        Email Channel
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">Total Sent: {data.channel_breakdown.email.count}</Typography>
                      <Chip
                        label={`Avg Open: ${data.channel_breakdown.email.open_rate}`}
                        size="small"
                        color="primary"
                        variant="outlined"
                        sx={{ fontWeight: 700 }}
                      />
                    </Box>
                  </Paper>

                  <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1.5 }}>
                      <WhatsAppIcon sx={{ color: '#25D366' }} />
                      <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                        WhatsApp Business API
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">Total Sent: {data.channel_breakdown.whatsapp.count}</Typography>
                      <Chip
                        label={`Avg Open: ${data.channel_breakdown.whatsapp.open_rate}`}
                        size="small"
                        color="success"
                        variant="outlined"
                        sx={{ fontWeight: 700 }}
                      />
                    </Box>
                  </Paper>
                </Stack>
              </Paper>
            </Grid>
          </Grid>

          {/* Sales Leaderboard Table */}
          <Paper variant="outlined" sx={{ p: 3, borderRadius: 3, width: '100%', boxSizing: 'border-box' }}>
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
              <TrophyIcon color="warning" /> Top Performing Sales Representatives
            </Typography>

            <Table>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>Team Member</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>Deals Closed</TableCell>
                  <TableCell sx={{ fontWeight: 700 }} align="right">Revenue Generated</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.leaderboard.length > 0 ? (
                  data.leaderboard.map((row, idx) => (
                    <TableRow key={idx}>
                      <TableCell sx={{ fontWeight: 600 }}>{row.name}</TableCell>
                      <TableCell>{row.deals_closed}</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700, color: 'success.main' }}>
                        {row.revenue}
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={3} align="center" sx={{ py: 3, color: 'text.secondary' }}>
                      No deals closed yet in this workspace. Deals will rank here as leads reach Closed Won.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Paper>
        </Box>
      ) : (
        <Typography color="error">Failed to load executive analytics.</Typography>
      )}
    </Box>
  );
};

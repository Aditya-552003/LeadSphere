import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ImportJob, ImportStatus } from '../entities/import-job.entity';
import { ExportJob, ExportStatus } from '../entities/export-job.entity';
import { Lead } from '../../lead/entities/lead.entity';
import { LeadActivity } from '../../lead/entities/lead-activity.entity';

const HEADER_SYNONYMS: Record<string, string> = {
  'first_name': 'first_name',
  'firstname': 'first_name',
  'fname': 'first_name',
  'name': 'first_name',
  'full_name': 'first_name',
  'last_name': 'last_name',
  'lastname': 'last_name',
  'lname': 'last_name',
  'surname': 'last_name',
  'email': 'email',
  'e-mail': 'email',
  'mail': 'email',
  'email_address': 'email',
  'contact_email': 'email',
  'phone': 'phone',
  'phone_number': 'phone',
  'mobile': 'phone',
  'cell': 'phone',
  'contact': 'phone',
  'company': 'company_name',
  'company_name': 'company_name',
  'organization': 'company_name',
  'org': 'company_name',
  'title': 'title',
  'designation': 'title',
  'job_title': 'title',
  'position': 'title',
  'role': 'title',
  'location': 'location',
  'city': 'location',
  'address': 'location',
  'place': 'location',
  'state': 'location',
  'country': 'location',
  'industry': 'industry',
  'category': 'industry',
  'sector': 'industry',
  'status': 'status',
  'stage': 'status',
};

@Injectable()
export class ImportExportService {
  constructor(
    @InjectRepository(ImportJob)
    private readonly importJobRepository: Repository<ImportJob>,
    @InjectRepository(ExportJob)
    private readonly exportJobRepository: Repository<ExportJob>,
    @InjectRepository(Lead)
    private readonly leadRepository: Repository<Lead>,
    @InjectRepository(LeadActivity)
    private readonly activityRepository: Repository<LeadActivity>,
  ) {}

  autoDetectMapping(headers: string[]): Record<string, string> {
    const mapping: Record<string, string> = {};

    headers.forEach((header) => {
      const cleanHeader = header.trim().toLowerCase().replace(/[\s\-_]+/g, '_');
      if (HEADER_SYNONYMS[cleanHeader]) {
        mapping[header] = HEADER_SYNONYMS[cleanHeader];
      } else {
        mapping[header] = 'ignore';
      }
    });

    return mapping;
  }

  async processCsvImport(
    tenantId: string,
    userId: string,
    filename: string,
    csvContent: string,
    columnMapping: Record<string, string>,
    deduplicationMode: 'skip' | 'overwrite' | 'create' = 'skip',
  ) {
    const lines = csvContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length <= 1) {
      throw new Error('CSV file is empty or missing data rows');
    }

    const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
    const rows = lines.slice(1);

    const importJob = this.importJobRepository.create({
      tenant_id: tenantId,
      created_by: userId,
      filename,
      total_rows: rows.length,
      status: ImportStatus.PROCESSING,
      column_mapping: columnMapping,
      error_log: [],
    });
    await this.importJobRepository.save(importJob);

    let successCount = 0;
    let failCount = 0;
    let dupCount = 0;
    const errorLog: Array<{ row: number; email?: string; reason: string }> = [];

    // Fetch existing leads for deduplication
    const existingLeads = await this.leadRepository.find({
      where: { tenant_id: tenantId },
      select: ['id', 'email', 'phone'],
    });

    const emailMap = new Map<string, Lead>();
    const phoneMap = new Map<string, Lead>();

    existingLeads.forEach((l) => {
      if (l.email) emailMap.set(l.email.toLowerCase(), l);
      if (l.phone) phoneMap.set(l.phone.replace(/\D/g, ''), l);
    });

    for (let i = 0; i < rows.length; i++) {
      const rowNum = i + 2; // header is row 1
      const values = this.parseCsvRow(rows[i]);

      const record: Record<string, any> = {};
      headers.forEach((h, index) => {
        const targetField = columnMapping[h];
        if (targetField && targetField !== 'ignore') {
          record[targetField] = values[index] ? values[index].trim() : '';
        }
      });

      const email = record.email ? record.email.toLowerCase() : null;
      const phoneDigits = record.phone ? record.phone.replace(/\D/g, '') : null;

      if (!record.first_name && !email) {
        failCount++;
        errorLog.push({ row: rowNum, email: email || '', reason: 'Missing lead name and email' });
        continue;
      }

      // Check deduplication
      const existingByEmail = email ? emailMap.get(email) : null;
      const existingByPhone = phoneDigits ? phoneMap.get(phoneDigits) : null;
      const existingLead = existingByEmail || existingByPhone;

      if (existingLead) {
        if (deduplicationMode === 'skip') {
          dupCount++;
          errorLog.push({ row: rowNum, email: email || '', reason: 'Duplicate lead found (skipped)' });
          continue;
        } else if (deduplicationMode === 'overwrite') {
          // Overwrite existing lead
          existingLead.first_name = record.first_name || existingLead.first_name;
          existingLead.last_name = record.last_name || existingLead.last_name;
          existingLead.full_name = `${existingLead.first_name} ${existingLead.last_name}`.trim();
          existingLead.company_name = record.company_name || existingLead.company_name;
          existingLead.designation = record.designation || record.title || existingLead.designation;
          if (record.estimated_value) {
            existingLead.custom = { ...(existingLead.custom || {}), estimated_value: Number(record.estimated_value) };
          }
          await this.leadRepository.save(existingLead);

          await this.activityRepository.save(
            this.activityRepository.create({
              tenant_id: tenantId,
              lead_id: existingLead.id,
              actor_membership_id: userId,
              type: 'LEAD_UPDATED',
              payload: { description: `Lead updated via CSV import (${filename})` },
            }),
          );
          successCount++;
          continue;
        }
      }

      // Create new lead
      const firstName = record.first_name || 'Lead';
      const lastName = record.last_name || '';
      const fullName = `${firstName} ${lastName}`.trim();

      const newLead = this.leadRepository.create({
        tenant_id: tenantId,
        first_name: firstName,
        last_name: lastName,
        full_name: fullName,
        email: email || undefined,
        email_normalized: email || undefined,
        phone: record.phone || undefined,
        phone_e164: record.phone ? record.phone.replace(/[^\d+]/g, '') : undefined,
        company_name: record.company_name || undefined,
        designation: record.designation || record.title || undefined,
        lead_score: 50,
        custom: { estimated_value: record.estimated_value ? Number(record.estimated_value) : 0 },
      });

      const saved = (await this.leadRepository.save(newLead)) as Lead;
      if (email) emailMap.set(email, saved);
      if (phoneDigits) phoneMap.set(phoneDigits, saved);

      await this.activityRepository.save(
        this.activityRepository.create({
          tenant_id: tenantId,
          lead_id: saved.id,
          actor_membership_id: userId,
          type: 'LEAD_IMPORTED',
          payload: { description: `Lead imported via CSV (${filename})` },
        }),
      );

      successCount++;
    }

    importJob.processed_rows = rows.length;
    importJob.successful_rows = successCount;
    importJob.failed_rows = failCount;
    importJob.duplicate_rows = dupCount;
    importJob.status = ImportStatus.COMPLETED;
    importJob.error_log = errorLog;

    await this.importJobRepository.save(importJob);

    return importJob;
  }

  async processDoclingPdfImport(
    tenantId: string,
    userId: string,
    filename: string,
    headers: string[],
    rows: string[][],
    columnMapping: Record<string, string>,
    deduplicationMode: 'skip' | 'overwrite' | 'create' = 'skip',
  ) {
    if (!rows || rows.length === 0) {
      throw new Error('PDF document contains no parsed lead rows');
    }

    const importJob = this.importJobRepository.create({
      tenant_id: tenantId,
      created_by: userId,
      filename,
      total_rows: rows.length,
      status: ImportStatus.PROCESSING,
      column_mapping: columnMapping,
      parsing_engine: 'docling',
      error_log: [],
    });
    await this.importJobRepository.save(importJob);

    let successCount = 0;
    let failCount = 0;
    let dupCount = 0;
    const errorLog: Array<{ row: number; email?: string; reason: string }> = [];

    const existingLeads = await this.leadRepository.find({
      where: { tenant_id: tenantId },
      select: ['id', 'email', 'phone'],
    });

    const emailMap = new Map<string, Lead>();
    const phoneMap = new Map<string, Lead>();

    existingLeads.forEach((l) => {
      if (l.email) emailMap.set(l.email.toLowerCase(), l);
      if (l.phone) phoneMap.set(l.phone.replace(/\D/g, ''), l);
    });

    for (let i = 0; i < rows.length; i++) {
      const rowNum = i + 1;
      const values = rows[i];

      const record: Record<string, any> = {};
      headers.forEach((h, index) => {
        const targetField = columnMapping[h];
        if (targetField && targetField !== 'ignore') {
          record[targetField] = values[index] ? values[index].trim() : '';
        }
      });

      const email = record.email ? record.email.toLowerCase() : null;
      const phoneDigits = record.phone ? record.phone.replace(/\D/g, '') : null;

      if (!record.first_name && !email) {
        failCount++;
        errorLog.push({ row: rowNum, email: email || '', reason: 'Missing lead name and email' });
        continue;
      }

      const existingByEmail = email ? emailMap.get(email) : null;
      const existingByPhone = phoneDigits ? phoneMap.get(phoneDigits) : null;
      const existingLead = existingByEmail || existingByPhone;

      if (existingLead) {
        if (deduplicationMode === 'skip') {
          dupCount++;
          errorLog.push({ row: rowNum, email: email || '', reason: 'Duplicate lead found (skipped)' });
          continue;
        } else if (deduplicationMode === 'overwrite') {
          existingLead.first_name = record.first_name || existingLead.first_name;
          existingLead.last_name = record.last_name || existingLead.last_name;
          existingLead.full_name = `${existingLead.first_name} ${existingLead.last_name}`.trim();
          existingLead.company_name = record.company_name || existingLead.company_name;
          existingLead.designation = record.designation || record.title || existingLead.designation;
          if (record.estimated_value) {
            existingLead.custom = { ...(existingLead.custom || {}), estimated_value: Number(record.estimated_value) };
          }
          await this.leadRepository.save(existingLead);

          await this.activityRepository.save(
            this.activityRepository.create({
              tenant_id: tenantId,
              lead_id: existingLead.id,
              actor_membership_id: userId,
              type: 'LEAD_UPDATED',
              payload: { description: `Lead updated via Docling PDF import (${filename})` },
            }),
          );
          successCount++;
          continue;
        }
      }

      const firstName = record.first_name || 'Lead';
      const lastName = record.last_name || '';
      const fullName = `${firstName} ${lastName}`.trim();

      const newLead = this.leadRepository.create({
        tenant_id: tenantId,
        first_name: firstName,
        last_name: lastName,
        full_name: fullName,
        email: email || undefined,
        email_normalized: email || undefined,
        phone: record.phone || undefined,
        phone_e164: record.phone ? record.phone.replace(/[^\d+]/g, '') : undefined,
        company_name: record.company_name || undefined,
        designation: record.designation || record.title || undefined,
        lead_score: 80,
        custom: { estimated_value: record.estimated_value ? Number(record.estimated_value) : 0 },
      });

      const saved = (await this.leadRepository.save(newLead)) as Lead;
      if (email) emailMap.set(email, saved);
      if (phoneDigits) phoneMap.set(phoneDigits, saved);

      await this.activityRepository.save(
        this.activityRepository.create({
          tenant_id: tenantId,
          lead_id: saved.id,
          actor_membership_id: userId,
          type: 'LEAD_IMPORTED',
          payload: { description: `Lead imported via Docling PDF (${filename})` },
        }),
      );

      successCount++;
    }

    importJob.processed_rows = rows.length;
    importJob.successful_rows = successCount;
    importJob.failed_rows = failCount;
    importJob.duplicate_rows = dupCount;
    importJob.status = ImportStatus.COMPLETED;
    importJob.error_log = errorLog;

    await this.importJobRepository.save(importJob);
    return importJob;
  }

  async getImportJobs(tenantId: string) {
    return this.importJobRepository.find({
      where: { tenant_id: tenantId },
      order: { created_at: 'DESC' },
    });
  }

  async getImportErrorReportCsv(tenantId: string, jobId: string): Promise<string> {
    const job = await this.importJobRepository.findOne({ where: { id: jobId, tenant_id: tenantId } });
    if (!job) throw new NotFoundException('Import job not found');

    let csv = 'Row Number,Email,Failure Reason\n';
    (job.error_log || []).forEach((err) => {
      const sanitizedReason = (err.reason || '').replace(/"/g, '""');
      csv += `${err.row},"${err.email || ''}","${sanitizedReason}"\n`;
    });

    return csv;
  }

  async processCsvExport(tenantId: string, userId: string): Promise<{ job: ExportJob; csv: string }> {
    const leads = await this.leadRepository.find({
      where: { tenant_id: tenantId },
      order: { created_at: 'DESC' },
    });

    const exportJob = this.exportJobRepository.create({
      tenant_id: tenantId,
      created_by: userId,
      format: 'csv',
      total_records: leads.length,
      status: ExportStatus.COMPLETED,
    });
    await this.exportJobRepository.save(exportJob);

    const headers = ['ID', 'First Name', 'Last Name', 'Company', 'Designation', 'Email', 'Phone', 'Score', 'Created At'];
    let csv = headers.join(',') + '\n';

    leads.forEach((l) => {
      const row = [
        l.id,
        this.sanitizeCsvCell(l.first_name),
        this.sanitizeCsvCell(l.last_name),
        this.sanitizeCsvCell(l.company_name),
        this.sanitizeCsvCell(l.designation),
        this.sanitizeCsvCell(l.email),
        this.sanitizeCsvCell(l.phone),
        l.lead_score,
        l.created_at ? new Date(l.created_at).toISOString() : '',
      ];
      csv += row.join(',') + '\n';
    });

    return { job: exportJob, csv };
  }

  async getExportJobs(tenantId: string) {
    return this.exportJobRepository.find({
      where: { tenant_id: tenantId },
      order: { created_at: 'DESC' },
    });
  }

  private sanitizeCsvCell(value?: string | null): string {
    if (!value) return '""';
    let str = String(value).trim();
    // CSV Formula Injection Defense: Prefix formula characters with a single quote
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'` + str;
    }
    return `"${str.replace(/"/g, '""')}"`;
  }

  private parseCsvRow(line: string): string[] {
    const values: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"' && (i === 0 || line[i - 1] !== '\\')) {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        values.push(current.replace(/^"|"$/g, ''));
        current = '';
      } else {
        current += char;
      }
    }
    values.push(current.replace(/^"|"$/g, ''));
    return values;
  }

  async detectDuplicates(
    tenantId: string,
    records: Array<{ email?: string; phone?: string }>,
  ): Promise<{ duplicateEmails: string[]; duplicatePhones: string[] }> {
    const existing = await this.leadRepository.find({
      where: { tenant_id: tenantId },
      select: ['email', 'phone'],
    });

    const existingEmails = new Set(
      existing.map((l) => l.email?.toLowerCase().trim()).filter(Boolean),
    );
    const existingPhones = new Set(
      existing.map((l) => l.phone?.replace(/[^\d+]/g, '')).filter(Boolean),
    );

    const duplicateEmails: string[] = [];
    const duplicatePhones: string[] = [];

    records.forEach((r) => {
      const emailClean = r.email?.toLowerCase().trim();
      const phoneClean = r.phone?.replace(/[^\d+]/g, '');

      if (emailClean && existingEmails.has(emailClean)) {
        duplicateEmails.push(emailClean);
      }
      if (phoneClean && existingPhones.has(phoneClean)) {
        duplicatePhones.push(phoneClean);
      }
    });

    return {
      duplicateEmails: Array.from(new Set(duplicateEmails)),
      duplicatePhones: Array.from(new Set(duplicatePhones)),
    };
  }

  async commitBulkLeads(
    tenantId: string,
    userId: string,
    filename: string,
    leadsData: any[],
    deduplicationMode: 'skip' | 'overwrite' | 'create' = 'skip',
  ) {
    const importJob = this.importJobRepository.create({
      tenant_id: tenantId,
      created_by: userId,
      filename,
      total_rows: leadsData.length,
      status: ImportStatus.PROCESSING,
      column_mapping: {},
      error_log: [],
    });
    await this.importJobRepository.save(importJob);

    let successCount = 0;
    let failCount = 0;
    let dupCount = 0;
    const errorLog: Array<{ row: number; email?: string; reason: string }> = [];

    const existingLeads = await this.leadRepository.find({
      where: { tenant_id: tenantId },
    });
    const emailMap = new Map<string, Lead>();
    const phoneMap = new Map<string, Lead>();

    existingLeads.forEach((l) => {
      if (l.email) emailMap.set(l.email.toLowerCase().trim(), l);
      if (l.phone) phoneMap.set(l.phone.replace(/[^\d+]/g, ''), l);
    });

    const savedLeads: Lead[] = [];

    for (let i = 0; i < leadsData.length; i++) {
      const row = leadsData[i];
      const fullName = row.full_name || `${row.first_name || ''} ${row.last_name || ''}`.trim() || 'Unnamed Lead';
      const nameParts = fullName.split(' ');
      const firstName = row.first_name || nameParts[0] || 'Lead';
      const lastName = row.last_name || nameParts.slice(1).join(' ') || '';
      const email = row.email ? row.email.toLowerCase().trim() : undefined;
      const phone = row.phone ? String(row.phone).trim() : undefined;
      const phoneE164 = phone ? phone.replace(/[^\d+]/g, '') : undefined;
      const companyName = row.company_name || row.company || undefined;
      const title = row.title || row.designation || undefined;
      const location = row.location || row.city || undefined;
      const industry = row.industry || undefined;
      const status = row.status || 'New';
      const custom = row.custom || {};

      let existingLead: Lead | undefined;
      if (email && emailMap.has(email)) existingLead = emailMap.get(email);
      else if (phoneE164 && phoneMap.has(phoneE164)) existingLead = phoneMap.get(phoneE164);

      if (existingLead) {
        dupCount++;
        if (deduplicationMode === 'skip') {
          continue;
        } else if (deduplicationMode === 'overwrite') {
          existingLead.first_name = firstName;
          existingLead.last_name = lastName;
          existingLead.full_name = fullName;
          if (companyName) existingLead.company_name = companyName;
          if (title) existingLead.designation = title;
          if (location) existingLead.location = location;
          if (industry) existingLead.industry = industry;
          existingLead.custom = { ...(existingLead.custom || {}), ...custom };

          const updated = await this.leadRepository.save(existingLead);
          savedLeads.push(updated);
          successCount++;
          continue;
        }
      }

      try {
        const lead = this.leadRepository.create({
          tenant_id: tenantId,
          first_name: firstName,
          last_name: lastName,
          full_name: fullName,
          company_name: companyName,
          designation: title,
          email,
          email_normalized: email,
          phone,
          phone_e164: phoneE164,
          location,
          industry,
          lead_score: 50,
          custom: { ...custom, location, industry },
        });

        const saved = await this.leadRepository.save(lead);
        if (email) emailMap.set(email, saved);
        if (phoneE164) phoneMap.set(phoneE164, saved);
        savedLeads.push(saved);
        successCount++;
      } catch (err: any) {
        failCount++;
        errorLog.push({ row: i + 1, email, reason: err.message || 'Validation error' });
      }
    }

    importJob.processed_rows = leadsData.length;
    importJob.successful_rows = successCount;
    importJob.failed_rows = failCount;
    importJob.duplicate_rows = dupCount;
    importJob.status = ImportStatus.COMPLETED;
    importJob.error_log = errorLog;

    await this.importJobRepository.save(importJob);

    return { importJob, savedLeads };
  }

  async extractLeadsWithGemini(
    fileType: 'pdf' | 'excel',
    rawContent: string,
    headers?: string[],
    rows?: any[][],
    pdfBase64?: string,
  ): Promise<Array<{
    full_name: string;
    first_name: string;
    last_name: string;
    email: string;
    phone: string;
    company_name: string;
    title: string;
    location: string;
    industry: string;
    status: string;
  }>> {
    const apiKey = process.env.GEMINI_API_KEY;
    const primaryModel = process.env.GEMINI_MODEL || 'gemini-3.6-flash';

    let contentToAnalyze = rawContent || '';
    if (!contentToAnalyze && headers && rows && rows.length > 0) {
      contentToAnalyze = `Headers: ${headers.join(', ')}\n` + rows.map((r) => r.join(', ')).join('\n');
    }

    if (apiKey) {
      try {
        const promptText = `You are an expert Sales Lead Extraction AI. Analyze the uploaded ${fileType.toUpperCase()} document/table and extract EVERY SINGLE row/contact record accurately into structured JSON objects.

TABLE COLUMN LAYOUT RECOGNITION & MAPPING:
The table in the PDF/Excel document contains contact columns. You must extract each row into these exact JSON fields:
- "full_name": The contact person's actual full name (e.g. "RAJ PRASAD MAURYA", "RAM BHAJAN KUSHWAHA", "SURJYA NARAYAN PATNAIK", "Kamal arora", "VINAY SINGH"). NEVER put email prefixes, email addresses, or company names in full_name!
- "email": The complete email address (e.g. "hchandra904@gmail.com", "rambhajan95@gmail.com", "ashutosh.mishra@gyandairy.com"). Combine split multi-line email text if needed.
- "phone": The complete phone number (e.g. "+919307048700", "+919838107135", "8840354633"). Combine split digits.
- "company_name": The organization/company name (e.g. "M/S RAJ MACHINERY CO.", "ENVIROZONE INSTRUMENTS PRIVATE LIMITED", "C P MILK AND FOOD PRODUCTS PVT LTD", "S K WOOLLEN INDUSTRIES", "SINGH ENTERPRISES").
- "location": The city/location (e.g. "Prayagraj", "Deoria", "Gorakhpur", "Bhadohi", "Mirzapur").
- "title": Job title or designation (e.g. "Executive", "Director", "Manager", "Owner"). Default to "Executive" if missing.
- "industry": Business type or category if present.
- "status": "New"

CRITICAL INSTRUCTION:
1. Extract EVERY contact row as an individual JSON object inside a single JSON array.
2. Ensure columns are correctly mapped without shifting names into title or email prefixes into full_name.
3. Output ONLY valid raw JSON array without markdown backticks or extra commentary.`;

        const parts: any[] = [{ text: promptText }];

        if (contentToAnalyze && contentToAnalyze.trim().length > 0) {
          parts.push({ text: `Source Document Text:\n${contentToAnalyze.substring(0, 40000)}` });
        }

        if (pdfBase64 && fileType === 'pdf') {
          const cleanBase64 = pdfBase64.replace(/^data:application\/pdf;base64,/, '').trim();
          if (cleanBase64.length > 0) {
            parts.push({
              inlineData: {
                mimeType: 'application/pdf',
                data: cleanBase64,
              },
            });
          }
        }

        if (parts.length > 1) {
          const modelsToTry = Array.from(
            new Set([primaryModel, 'gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-flash-latest', 'gemini-3.6-flash', 'gemini-2.5-flash']),
          ).filter(Boolean) as string[];

          for (const targetModel of modelsToTry) {
            // Support exponential backoff retries for transient 503 / 429 errors
            for (let attempt = 0; attempt < 3; attempt++) {
              try {
                const response = await fetch(
                  `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=${apiKey}`,
                  {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      contents: [{ parts }],
                    }),
                  },
                );

                if (response.ok) {
                  const resData: any = await response.json();
                  const candidateText = resData.candidates?.[0]?.content?.parts?.[0]?.text;
                  if (candidateText) {
                    const extractedLeads = this.parseGeminiResponseText(candidateText);
                    if (extractedLeads.length > 0) {
                      return extractedLeads;
                    }
                  }
                } else if (response.status === 503 || response.status === 429) {
                  console.warn(`Gemini model ${targetModel} returned HTTP ${response.status} (attempt ${attempt + 1}/3), waiting before retry...`);
                  await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
                  continue;
                } else {
                  console.warn(`Gemini model ${targetModel} returned HTTP ${response.status}`);
                  break;
                }
              } catch (err) {
                console.error(`Gemini model ${targetModel} fetch error:`, err);
                break;
              }
            }
          }
        }
      } catch (err) {
        console.error('Gemini API extraction exception:', err);
      }
    }

    // High-precision fallback parser when Gemini is offline or unconfigured
    return this.fallbackLeadExtraction(contentToAnalyze, headers, rows);
  }

  private parseGeminiResponseText(candidateText: string): any[] {
    let rawItems: any[] = [];
    const cleanText = candidateText.replace(/```json/gi, '').replace(/```/g, '').trim();

    try {
      const parsed = JSON.parse(cleanText);
      if (Array.isArray(parsed)) {
        rawItems = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const arrayKey = Object.keys(parsed).find((k) => Array.isArray(parsed[k]));
        if (arrayKey) rawItems = parsed[arrayKey];
      }
    } catch (e) {
      const arrayMatch = candidateText.match(/\[\s*\{[\s\S]*\}\s*\]/);
      if (arrayMatch) {
        try {
          const parsed = JSON.parse(arrayMatch[0]);
          if (Array.isArray(parsed)) rawItems = parsed;
        } catch (err) {}
      }
    }

    if (rawItems.length === 0) return [];

    return rawItems.map((item) => {
      let email = item.email || item.email_address || item.mail || '';
      let phone = item.phone || item.phone_number || item.mobile || item.contact || '';
      let company = item.company_name || item.company || item.organization || item.org || '';
      let title = item.title || item.designation || item.job_title || item.role || item.position || '';
      let location = item.location || item.city || item.address || '';
      let industry = item.industry || item.sector || '';
      let status = item.status || 'New';
      let rawName = item.full_name || item.name || item.contact_name || `${item.first_name || ''} ${item.last_name || ''}`.trim();

      // Detect and fix column swapping (e.g. Email prefix in full_name, Person Name in title)
      const isEmailPrefix = (str: string) => !str.includes(' ') && (str.includes('@') || /^[a-z0-9._-]+$/i.test(str.trim()));
      const isPersonName = (str: string) => /^[A-Za-z\s]{3,}$/.test(str.trim()) && !/executive|manager|director|vp|ceo|lead/i.test(str);

      if (isEmailPrefix(rawName)) {
        if (!email && rawName.includes('@')) {
          email = rawName.trim();
        }
        if (title && isPersonName(title)) {
          rawName = title.trim();
          title = 'Executive';
        } else if (company && isPersonName(company)) {
          rawName = company.trim();
          company = '';
        } else if (location && isPersonName(location)) {
          rawName = location.trim();
          location = '';
        }
      }

      if (!email && rawName) {
        const foundEmail = rawName.match(/([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+)/);
        if (foundEmail) {
          email = foundEmail[0];
          rawName = rawName.replace(email, '').trim();
        }
      }

      if (!phone && rawName) {
        const foundPhone = rawName.match(/(\+?\d{10,13}|\+?\d{2,4}[-.\s]?\d{3,5}[-.\s]?\d{4,5})/);
        if (foundPhone) {
          phone = foundPhone[0];
          rawName = rawName.replace(phone, '').trim();
        }
      }

      rawName = rawName.replace(/^\d+\s+/, '').trim();
      const fullName = rawName || 'Lead Contact';
      const firstName = item.first_name || fullName.split(' ')[0] || 'Lead';
      const lastName = item.last_name || fullName.split(' ').slice(1).join(' ') || '';

      return {
        full_name: fullName,
        first_name: firstName,
        last_name: lastName,
        email,
        phone,
        company_name: company,
        title: title || 'Executive',
        location,
        industry,
        status,
      };
    });
  }

  private fallbackLeadExtraction(contentToAnalyze: string, headers?: string[], rows?: any[][]): any[] {
    const extracted: any[] = [];

    // Check if rows are valid (non-corrupt)
    const isCorruptRows = rows && rows.some((r) => {
      const col0 = String(r[0] || '').trim();
      return col0.includes('@') || /^[a-z0-9._-]+$/i.test(col0);
    });

    if (rows && rows.length > 0 && headers && headers.length > 0 && !isCorruptRows) {
      const mapping = this.autoDetectMapping(headers);
      rows.forEach((r) => {
        const item: any = {
          full_name: '',
          first_name: '',
          last_name: '',
          email: '',
          phone: '',
          company_name: '',
          title: 'Executive',
          location: '',
          industry: '',
          status: 'New',
        };
        headers.forEach((h, idx) => {
          const target = mapping[h];
          const val = String(r[idx] || '').trim();
          if (target && target !== 'ignore' && val) {
            item[target] = val;
          }
        });
        if (!item.full_name) {
          item.full_name = `${item.first_name || ''} ${item.last_name || ''}`.trim() || 'Lead Contact';
        }
        if (!item.first_name && item.full_name) {
          const parts = item.full_name.split(' ');
          item.first_name = parts[0] || 'Lead';
          item.last_name = parts.slice(1).join(' ') || '';
        }
        extracted.push(item);
      });
    } else if (contentToAnalyze) {
      // Pre-process text to reassemble split multi-line table cells (e.g. email, phone, company split across PDF rows)
      const rawLines = contentToAnalyze.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

      // 1. First Pass: Re-stitch split email tokens and phone tokens
      const normalizedLines: string[] = [];
      for (let i = 0; i < rawLines.length; i++) {
        let cur = rawLines[i];

        // If next line is an email domain continuation (e.g. cur ends with "@gmail." and next is "com", or cur is "ashutosh." and next is "mishra@...")
        while (i + 1 < rawLines.length) {
          const next = rawLines[i + 1];
          const combined = (cur + next).replace(/\s+/g, '');
          const combinedWithSpace = cur + ' ' + next;

          if (/@/.test(combined) && !/@/.test(cur) && /^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+/.test(combined)) {
            cur = combined;
            i++;
          } else if (/@/.test(cur) && /\.[a-z]{2,6}$/i.test(combined) && !/\.[a-z]{2,6}$/i.test(cur)) {
            cur = combined;
            i++;
          } else if (/^\+?\d{8,11}$/.test(cur.replace(/\s+/g, '')) && /^\d{2,4}$/.test(next.trim())) {
            cur = cur + next;
            i++;
          } else {
            break;
          }
        }
        normalizedLines.push(cur);
      }

      // 2. Second Pass: Chunk records based on record indices or email/phone anchors
      // In PDFs with table formats: Index (1, 2, 3...) or Email address anchors each contact block
      interface ContactBlock {
        index?: number;
        emails: string[];
        phones: string[];
        tokens: string[];
      }

      const blocks: ContactBlock[] = [];
      let currentBlock: ContactBlock = { emails: [], phones: [], tokens: [] };

      const flushBlock = () => {
        if (currentBlock.emails.length > 0 || currentBlock.phones.length > 0 || currentBlock.tokens.length > 0) {
          blocks.push(currentBlock);
          currentBlock = { emails: [], phones: [], tokens: [] };
        }
      };

      for (let i = 0; i < normalizedLines.length; i++) {
        const line = normalizedLines[i];

        // Check if line is a pure row index (e.g. "1", "2", "3" ...)
        const isIndex = /^\d{1,4}$/.test(line.trim());
        const emailMatch = line.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
        const phoneMatch = line.match(/(\+?\d{1,3}[\s-]?)?\(?\d{3,5}\)?[\s.-]?\d{3,5}[\s.-]?\d{2,5}/);

        if (isIndex && (currentBlock.emails.length > 0 || currentBlock.phones.length > 0)) {
          flushBlock();
          currentBlock.index = parseInt(line.trim(), 10);
          continue;
        }

        if (emailMatch) {
          const email = emailMatch[0].toLowerCase();
          currentBlock.emails.push(email);
          const rem = line.replace(emailMatch[0], '').trim();
          if (rem) currentBlock.tokens.push(rem);
        } else if (phoneMatch && phoneMatch[0].replace(/\D/g, '').length >= 10) {
          currentBlock.phones.push(phoneMatch[0].trim());
          const rem = line.replace(phoneMatch[0], '').trim();
          if (rem) currentBlock.tokens.push(rem);
        } else {
          currentBlock.tokens.push(line);
        }
      }
      flushBlock();

      // 3. Third Pass: Extract structured contacts from each block
      blocks.forEach((blk, idx) => {
        const email = blk.emails[0] || '';
        const phone = blk.phones[0] || '';

        let fullName = '';
        let companyName = '';
        let location = '';
        let industry = '';

        const knownCities = [
          'Prayagraj',
          'Deoria',
          'Gorakhpur',
          'Bhadohi',
          'Mirzapur',
          'Fatehpur',
          'Bahraich',
          'Maharajganj',
          'Lucknow',
          'Kanpur',
          'Varanasi',
          'Delhi',
          'Noida',
          'Mumbai',
          'Bangalore',
        ];

        // Clean tokens of any stray tabs or delimiters
        const flatTokens: string[] = [];
        blk.tokens.forEach((t) => {
          t.split(/\t|\n|\|/).forEach((sub) => {
            const trimmed = sub.trim().replace(/^[\d+.]\s*/, '');
            if (trimmed && trimmed.length > 1 && !/^\d+$/.test(trimmed)) {
              flatTokens.push(trimmed);
            }
          });
        });

        // Identify location
        for (let tIdx = 0; tIdx < flatTokens.length; tIdx++) {
          const tok = flatTokens[tIdx];
          const matchedCity = knownCities.find((c) => new RegExp(`\\b${c}\\b`, 'i').test(tok));
          if (matchedCity) {
            location = matchedCity;
            // Remove city word from token
            flatTokens[tIdx] = tok.replace(new RegExp(`\\b${matchedCity}\\b`, 'gi'), '').trim();
            break;
          }
        }

        // Identify company and full name
        const remaining = flatTokens.filter(Boolean);
        remaining.forEach((tok) => {
          if (
            /CO\.|LIMITED|PVT|LTD|INDUSTRIES|ENTERPRISES|INC|CORP|SOLVENT|INSTRUMENTS|PRODUCTS|WOOLLEN|MACHINERY|GLASS|PACKAGING|AGRO|EXPORT/i.test(
              tok,
            ) ||
            /^M\/S/i.test(tok)
          ) {
            if (!companyName) {
              companyName = tok;
            } else {
              companyName += ' ' + tok;
            }
          } else if (/^[A-Za-z\s]{3,}$/.test(tok) && !/manufacturing|flasas|bricks|carpet|rice|pipes/i.test(tok)) {
            if (!fullName) {
              fullName = tok;
            } else if (!companyName) {
              companyName = tok;
            }
          } else if (/manufacturing|carpet|rice|bricks|pipes|flour|feed|namkeen/i.test(tok)) {
            industry = tok;
          }
        });

        if (!fullName && email) {
          const prefix = email.split('@')[0];
          fullName = prefix.charAt(0).toUpperCase() + prefix.slice(1);
        }

        if (fullName || email || phone) {
          const parts = (fullName || 'Lead Contact').split(' ');
          extracted.push({
            full_name: fullName || `Lead #${idx + 1}`,
            first_name: parts[0] || 'Lead',
            last_name: parts.slice(1).join(' ') || '',
            email,
            phone,
            company_name: companyName || 'Business Entity',
            title: 'Executive',
            location,
            industry: industry || 'Manufacturing & Trade',
            status: 'New',
          });
        }
      });
    }

    return extracted;
  }
}


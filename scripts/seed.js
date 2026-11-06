const { Client } = require('pg');
const argon2 = require('argon2');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../apps/backend/.env') });

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error('DATABASE_URL is not set in apps/backend/.env');
  process.exit(1);
}

async function seed() {
  const client = new Client({
    connectionString: databaseUrl,
    ssl: { rejectUnauthorized: false },
  });

  await client.connect();
  console.log('Connected to PostgreSQL for seeding...');

  try {
    await client.query('BEGIN');

    // 1. Create Default Tenants
    const tenant1Res = await client.query(`
      INSERT INTO tenants (name, slug, status, plan, timezone, currency, branding, settings, created_at, updated_at)
      VALUES 
        ('Apex Digital Corp', 'apex-digital', 'active', 'enterprise', 'UTC', 'USD', '{}', '{}', NOW(), NOW())
      ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
      RETURNING id, name, slug;
    `);
    const apexTenant = tenant1Res.rows[0];

    const tenant2Res = await client.query(`
      INSERT INTO tenants (name, slug, status, plan, timezone, currency, branding, settings, created_at, updated_at)
      VALUES 
        ('Cokooon Technologies', 'cokooon-tech', 'active', 'pro', 'UTC', 'USD', '{}', '{}', NOW(), NOW())
      ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
      RETURNING id, name, slug;
    `);
    const cokooonTenant = tenant2Res.rows[0];

    console.log(`Tenants ready: ${apexTenant.name} (${apexTenant.id}), ${cokooonTenant.name} (${cokooonTenant.id})`);

    // 2. Hash Passwords
    const superAdminPassHash = await argon2.hash('LeadSphere2026!');
    const demoPassHash = await argon2.hash('Password123!');

    // 3. Create Users
    const superAdminRes = await client.query(`
      INSERT INTO users (email, password_hash, full_name, is_platform_admin, mfa_enabled, status, created_at, updated_at)
      VALUES 
        ('admin@leadsphere.io', $1, 'Platform Super Admin', true, false, 'active', NOW(), NOW())
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, is_platform_admin = true
      RETURNING id, email, full_name;
    `, [superAdminPassHash]);
    const superAdmin = superAdminRes.rows[0];

    const apexAdminRes = await client.query(`
      INSERT INTO users (email, password_hash, full_name, is_platform_admin, mfa_enabled, status, created_at, updated_at)
      VALUES 
        ('admin@apexdigital.test', $1, 'Alex Vance', false, false, 'active', NOW(), NOW())
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id, email, full_name;
    `, [demoPassHash]);
    const apexAdmin = apexAdminRes.rows[0];

    const cokooonAdminRes = await client.query(`
      INSERT INTO users (email, password_hash, full_name, is_platform_admin, mfa_enabled, status, created_at, updated_at)
      VALUES 
        ('rahul@cokooon.com', $1, 'Rahul Sharma', false, false, 'active', NOW(), NOW())
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id, email, full_name;
    `, [demoPassHash]);
    const cokooonAdmin = cokooonAdminRes.rows[0];

    console.log(`Users ready: ${superAdmin.email}, ${apexAdmin.email}, ${cokooonAdmin.email}`);

    // 4. Create Memberships
    await client.query(`
      INSERT INTO memberships (tenant_id, user_id, role_id, status, created_at, updated_at)
      VALUES 
        ($1, $2, 'COMPANY_ADMIN', 'active', NOW(), NOW()),
        ($3, $4, 'COMPANY_ADMIN', 'active', NOW(), NOW())
      ON CONFLICT DO NOTHING;
    `, [apexTenant.id, apexAdmin.id, cokooonTenant.id, cokooonAdmin.id]);

    // 5. Seed Initial Pipeline Stages for Apex Tenant
    const stages = [
      { name: 'Lead In', position: 1, probability: 10, color: '#3b82f6' },
      { name: 'Contact Made', position: 2, probability: 30, color: '#eab308' },
      { name: 'Meeting Scheduled', position: 3, probability: 60, color: '#8b5cf6' },
      { name: 'Proposal Sent', position: 4, probability: 80, color: '#f97316' },
      { name: 'Closed Won', position: 5, probability: 100, color: '#22c55e', is_won: true },
    ];

    for (const stage of stages) {
      await client.query(`
        INSERT INTO pipeline_stages (tenant_id, name, position, probability, color, is_won, is_lost, is_active, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, false, true, NOW())
        ON CONFLICT DO NOTHING;
      `, [apexTenant.id, stage.name, stage.position, stage.probability, stage.color, !!stage.is_won]);
    }

    // 6. Seed Sample Leads for Apex Tenant
    const sampleLeads = [
      {
        fullName: 'Jordan Belfort',
        companyName: 'Stratton Oakmont Tech',
        email: 'jordan@stratton.test',
        phone: '+1 (555) 234-5678',
        score: 85,
      },
      {
        fullName: 'Sarah Connor',
        companyName: 'Cyberdyne Systems',
        email: 'sarah@cyberdyne.test',
        phone: '+1 (555) 876-5432',
        score: 92,
      },
      {
        fullName: 'Thomas Anderson',
        companyName: 'Metacortex Software',
        email: 'thomas@metacortex.test',
        phone: '+1 (555) 333-4444',
        score: 74,
      },
    ];

    for (const l of sampleLeads) {
      await client.query(`
        INSERT INTO leads (tenant_id, full_name, company_name, email, email_normalized, phone, phone_e164, lead_score, score_source, custom, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'rule_engine', '{}', NOW(), NOW())
        ON CONFLICT DO NOTHING;
      `, [apexTenant.id, l.fullName, l.companyName, l.email, l.email.toLowerCase(), l.phone, l.phone.replace(/[^\d+]/g, ''), l.score]);
    }

    // 7. Seed Sample Lead for Cokooon Tenant (Verifying Isolation)
    await client.query(`
      INSERT INTO leads (tenant_id, full_name, company_name, email, email_normalized, phone, phone_e164, lead_score, score_source, custom, created_at, updated_at)
      VALUES ($1, 'Vikram Mehta', 'Bangalore FinTech Ltd', 'vikram@mehta.test', 'vikram@mehta.test', '+91 98765 43210', '+919876543210', 88, 'rule_engine', '{}', NOW(), NOW())
      ON CONFLICT DO NOTHING;
    `, [cokooonTenant.id]);

    await client.query('COMMIT');
    console.log('✅ Seeding completed successfully!');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Seeding failed, rolled back:', err);
    throw err;
  } finally {
    await client.end();
  }
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});

const { createDbClient } = require('./db_client');

async function clean() {
  const client = createDbClient();
  await client.connect();
  console.log('Connected to PostgreSQL.');

  try {
    await client.query('BEGIN');

    // 1. Delete all demo Leads and related data
    console.log('Cleaning leads and activities...');
    await client.query('DELETE FROM lead_activities');
    await client.query('DELETE FROM lead_notes');
    await client.query('DELETE FROM lead_tags');
    await client.query('DELETE FROM leads');

    // 2. Clean campaigns, jobs, documents, conversations, pipelines
    console.log('Cleaning import/export jobs, campaigns, documents, conversations...');
    await client.query('DELETE FROM import_jobs');
    await client.query('DELETE FROM export_jobs');
    await client.query('DELETE FROM campaign_steps');
    await client.query('DELETE FROM campaign_members');
    await client.query('DELETE FROM campaigns');
    await client.query('DELETE FROM document_versions');
    await client.query('DELETE FROM documents');
    await client.query('DELETE FROM messages');
    await client.query('DELETE FROM conversations');
    await client.query('DELETE FROM followups');
    await client.query('DELETE FROM pipeline_stages');
    await client.query('DELETE FROM tags');
    await client.query('DELETE FROM email_templates');
    await client.query('DELETE FROM custom_fields');

    // 3. Clean memberships, invitations, group members, groups
    console.log('Cleaning memberships and groups...');
    await client.query('DELETE FROM invitations');
    await client.query('DELETE FROM group_members');
    await client.query('DELETE FROM groups');
    await client.query('DELETE FROM permission_overrides');
    await client.query('DELETE FROM role_permissions');
    await client.query('DELETE FROM roles');
    await client.query('DELETE FROM memberships');

    // 4. Clean sessions
    console.log('Cleaning sessions...');
    await client.query('DELETE FROM sessions');

    // 5. Clean tenants
    console.log('Cleaning demo tenants...');
    await client.query('DELETE FROM tenants');

    // 6. Delete all users EXCEPT admin@leadsphere.io
    console.log('Cleaning users except admin@leadsphere.io...');
    await client.query("DELETE FROM users WHERE email != 'admin@leadsphere.io'");

    await client.query('COMMIT');
    console.log('Clean-up committed successfully!');

    // Verify remaining state
    console.log('\n--- VERIFICATION OF REMAINING DATA ---');
    const userRes = await client.query('SELECT id, email, full_name FROM users');
    console.log('Users remaining:', userRes.rows);

    const tables = ['tenants', 'memberships', 'leads', 'lead_activities', 'import_jobs', 'sessions'];
    for (const t of tables) {
      const c = await client.query(`SELECT COUNT(*) FROM "${t}"`);
      console.log(`${t} count:`, c.rows[0].count);
    }
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error during cleanup, transaction rolled back:', err);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

clean();

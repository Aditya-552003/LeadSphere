const { createDbClient } = require('./db_client');

async function check() {
  const client = createDbClient();
  await client.connect();
  try {
    const c = await client.query('SELECT COUNT(*) FROM leads');
    console.log('Total Leads:', c.rows[0].count);
    const rows = await client.query('SELECT id, tenant_id, full_name, email, phone FROM leads LIMIT 10');
    console.log('Leads in DB:', rows.rows);

    const importJobs = await client.query('SELECT * FROM import_jobs');
    console.log('Import Jobs in DB:', importJobs.rows);
  } finally {
    await client.end();
  }
}

check().catch((err) => {
  console.error(err);
  process.exit(1);
});

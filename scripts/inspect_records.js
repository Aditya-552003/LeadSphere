const { createDbClient } = require('./db_client');

async function run() {
  const client = createDbClient();
  await client.connect();
  try {
    console.log('--- USERS ---');
    const users = await client.query('SELECT id, email, full_name, created_at FROM users');
    console.log(users.rows);

    console.log('--- TENANTS ---');
    const tenants = await client.query('SELECT id, name, slug FROM tenants');
    console.log(tenants.rows);

    console.log('--- LEADS ---');
    const leads = await client.query('SELECT id, first_name, last_name, company_name, email FROM leads');
    console.log(leads.rows);
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

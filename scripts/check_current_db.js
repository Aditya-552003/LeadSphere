const { createDbClient } = require('./db_client');

async function run() {
  const client = createDbClient();
  await client.connect();
  try {
    const users = await client.query('SELECT id, email, full_name, is_platform_admin, status, created_at FROM users');
    console.log('USERS:', users.rows);

    const memberships = await client.query('SELECT * FROM memberships');
    console.log('MEMBERSHIPS:', memberships.rows);

    const tenants = await client.query('SELECT * FROM tenants');
    console.log('TENANTS:', tenants.rows);
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

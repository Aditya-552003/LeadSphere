const { createDbClient } = require('./db_client');

async function run() {
  const client = createDbClient();
  await client.connect();
  try {
    console.log('Connected to PostgreSQL.');

    const res = await client.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name;
    `);

    console.log('--- Current Table Counts ---');
    for (const row of res.rows) {
      try {
        const c = await client.query(`SELECT COUNT(*) FROM "${row.table_name}"`);
        console.log(`${row.table_name}: ${c.rows[0].count}`);
      } catch (e) {
        console.log(`${row.table_name}: [error: ${e.message}]`);
      }
    }
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

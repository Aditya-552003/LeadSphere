const { createDbClient } = require('./db_client');

async function checkCols() {
  const client = createDbClient();
  await client.connect();
  try {
    const res = await client.query(`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_name = 'users';
    `);
    console.log('USER COLUMNS:', res.rows.map((r) => r.column_name));
  } finally {
    await client.end();
  }
}

checkCols().catch((err) => {
  console.error(err);
  process.exit(1);
});

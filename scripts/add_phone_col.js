const { createDbClient } = require('./db_client');

async function addPhoneColumn() {
  const client = createDbClient();
  await client.connect();
  try {
    console.log('Adding phone column to users table...');
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;`);
    console.log('Column added successfully.');

    const [, , email, phone] = process.argv;
    if (email && phone) {
      await client.query(`UPDATE users SET phone = $1 WHERE email = $2;`, [phone, email]);
      console.log(`Updated phone for ${email}`);
    }
  } finally {
    await client.end();
  }
}

addPhoneColumn().catch((err) => {
  console.error(err);
  process.exit(1);
});

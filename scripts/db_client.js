const { Client } = require('pg');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../apps/backend/.env') });

/**
 * Create a PostgreSQL client configured from DATABASE_URL in apps/backend/.env.
 */
function createDbClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set in apps/backend/.env');
  }

  return new Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
  });
}

module.exports = { createDbClient };

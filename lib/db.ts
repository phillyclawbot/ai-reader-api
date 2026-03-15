import { Pool, QueryResult } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

export async function query(text: string, params?: unknown[]): Promise<QueryResult> {
  return pool.query(text, params);
}

// Run migration to create ar_ tables if they don't exist
export async function migrate() {
  await query(`
    CREATE TABLE IF NOT EXISTS ar_users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      device_id TEXT UNIQUE NOT NULL,
      apple_user_id TEXT UNIQUE,
      tier TEXT NOT NULL DEFAULT 'free',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS ar_subscriptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES ar_users(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL,
      transaction_id TEXT UNIQUE NOT NULL,
      original_transaction_id TEXT,
      expires_at TIMESTAMPTZ,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS ar_usage (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES ar_users(id) ON DELETE CASCADE,
      date DATE NOT NULL DEFAULT CURRENT_DATE,
      query_count INTEGER DEFAULT 0,
      UNIQUE(user_id, date)
    );

    CREATE TABLE IF NOT EXISTS ar_queries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES ar_users(id),
      query_type TEXT NOT NULL,
      provider TEXT NOT NULL,
      tokens_in INTEGER,
      tokens_out INTEGER,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_ar_usage_user_date ON ar_usage(user_id, date);
    CREATE INDEX IF NOT EXISTS idx_ar_queries_user_created ON ar_queries(user_id, created_at);
  `);
}

// Get or create user by device ID
export async function getOrCreateUser(deviceId: string) {
  let result = await query("SELECT * FROM ar_users WHERE device_id = $1", [deviceId]);
  if (result.rows.length === 0) {
    result = await query(
      "INSERT INTO ar_users (device_id) VALUES ($1) RETURNING *",
      [deviceId]
    );
  }
  return result.rows[0];
}

// Get today's usage count for a user
export async function getTodayUsage(userId: string): Promise<number> {
  const result = await query(
    "SELECT query_count FROM ar_usage WHERE user_id = $1 AND date = CURRENT_DATE",
    [userId]
  );
  return result.rows.length > 0 ? result.rows[0].query_count : 0;
}

// Increment today's usage count
export async function incrementUsage(userId: string): Promise<number> {
  const result = await query(
    `INSERT INTO ar_usage (user_id, date, query_count)
     VALUES ($1, CURRENT_DATE, 1)
     ON CONFLICT (user_id, date)
     DO UPDATE SET query_count = ar_usage.query_count + 1
     RETURNING query_count`,
    [userId]
  );
  return result.rows[0].query_count;
}

// Log an AI query
export async function logQuery(
  userId: string,
  queryType: string,
  provider: string,
  tokensIn?: number,
  tokensOut?: number
) {
  await query(
    `INSERT INTO ar_queries (user_id, query_type, provider, tokens_in, tokens_out)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, queryType, provider, tokensIn ?? null, tokensOut ?? null]
  );
}

export default pool;

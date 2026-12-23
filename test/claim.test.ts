import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { claimOrder } from '../src/orders/claimOrder.ts';

test('only one of 20 couriers gets the order', async () => {
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 20 });
  try {
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await db.query(readFileSync('migrations/001_core.sql', 'utf8'));
    await db.query(`INSERT INTO users (email,password_hash,role)
      SELECT 'u'||i||'@test.local','x', CASE WHEN i<=20 THEN 'courier' ELSE 'customer' END::user_role
      FROM generate_series(1,21) i`);
    await db.query(`INSERT INTO restaurants (owner_id,name) VALUES (21,'Test')`);
    await db.query(`INSERT INTO orders (customer_id,restaurant_id,status) VALUES (21,1,'ready')`);
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => claimOrder(db, 1, i + 1)));
    assert.equal(results.filter(Boolean).length, 1);
    const winner = results.indexOf(true) + 1;
    assert.equal(await claimOrder(db, 1, winner), true);
  } finally {
    await db.end();
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { createApp } from '../src/app.ts';

test('register, login, order twice with one key', async () => {
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  for (const f of ['001_core', '002_app']) await db.query(readFileSync(`migrations/${f}.sql`, 'utf8'));
  const server = createApp(db, 'test-secret').listen(0);
  const url = `http://localhost:${(server.address() as { port: number }).port}/api`;
  const post = (path: string, body: unknown, headers = {}) =>
    fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    const user = { email: 'a@test.com', password: 'password123' };
    assert.equal((await post('/register', user)).status, 201);
    const { token } = await (await post('/login', user)).json() as { token: string };
    await db.query(`INSERT INTO restaurants (owner_id,name) VALUES (1,'R'); INSERT INTO dishes (restaurant_id,name,price_cents) VALUES (1,'Soup',500)`);
    const order = { restaurantId: 1, address: 'Test street 1', items: [{ dishId: 1, quantity: 2 }] };
    const headers = { Authorization: `Bearer ${token}`, 'Idempotency-Key': 'key-12345' };
    const both = await Promise.all([post('/orders', order, headers), post('/orders', order, headers)]);
    assert.deepEqual(both.map(r => r.status), [201, 201]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM orders')).rows[0].n, 1);
  } finally {
    server.close();
    await db.end();
  }
});

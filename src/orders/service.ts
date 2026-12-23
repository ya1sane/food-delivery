import type { Pool } from 'pg';
import { AppError } from '../errors.ts';

export type NewOrder = { restaurantId: number; address: string; items: { dishId: number; quantity: number }[] };

export async function createOrder(db: Pool, customerId: number, key: string, o: NewOrder): Promise<number> {
  const tx = await db.connect();
  try {
    await tx.query('BEGIN');
    // Parallel requests with the same key wait for each other here.
    await tx.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [customerId, key]);
    const old = await tx.query('SELECT id FROM orders WHERE customer_id=$1 AND idempotency_key=$2', [customerId, key]);
    if (old.rows[0]) { await tx.query('COMMIT'); return old.rows[0].id; }
    const address = await tx.query('INSERT INTO addresses (user_id,line) VALUES ($1,$2) RETURNING id', [customerId, o.address]);
    const restaurant = await tx.query('SELECT id FROM restaurants WHERE id=$1', [o.restaurantId]);
    if (!restaurant.rowCount) throw new AppError(404, 'restaurant-not-found');
    const order = await tx.query(
      'INSERT INTO orders (customer_id,restaurant_id,address_id,idempotency_key) VALUES ($1,$2,$3,$4) RETURNING id',
      [customerId, o.restaurantId, address.rows[0].id, key]);
    const id: number = order.rows[0].id;
    for (const item of o.items) {
      // The price is taken from the database, never from the client.
      const added = await tx.query(
        `INSERT INTO order_items (order_id,dish_id,quantity,price_cents)
         SELECT $1,id,$2,price_cents FROM dishes WHERE id=$3 AND restaurant_id=$4`,
        [id, item.quantity, item.dishId, o.restaurantId]);
      if (!added.rowCount) throw new AppError(422, 'dish-not-available');
    }
    await tx.query('COMMIT');
    return id;
  } catch (e) {
    await tx.query('ROLLBACK');
    throw e;
  } finally {
    tx.release();
  }
}

const moves = {
  cooking: { from: 'new', role: 'restaurant', own: 'restaurant_id IN (SELECT id FROM restaurants WHERE owner_id=$2)' },
  ready: { from: 'cooking', role: 'restaurant', own: 'restaurant_id IN (SELECT id FROM restaurants WHERE owner_id=$2)' },
  delivered: { from: 'taken', role: 'courier', own: 'courier_id=$2' },
  cancelled: { from: 'new', role: 'customer', own: 'customer_id=$2' },
} as const;
export type Target = keyof typeof moves;

export async function changeStatus(db: Pool, orderId: number, user: { id: number; role: string }, to: Target) {
  const move = moves[to];
  if (user.role !== move.role) throw new AppError(403, 'forbidden');
  const done = await db.query(
    `UPDATE orders SET status=$3 WHERE id=$1 AND ${move.own} AND status=$4`, [orderId, user.id, to, move.from]);
  if (done.rowCount) return;
  const mine = await db.query(`SELECT 1 FROM orders WHERE id=$1 AND ${move.own}`, [orderId, user.id]);
  // Someone else's order looks the same as a missing one.
  throw mine.rowCount ? new AppError(409, 'wrong-status') : new AppError(404, 'order-not-found');
}

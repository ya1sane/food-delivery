import type { Pool } from 'pg';

// One atomic UPDATE: the check and the write cannot be split by another request.
export async function claimOrder(db: Pool, orderId: number, courierId: number): Promise<boolean> {
  const result = await db.query(
    `UPDATE orders SET courier_id = $2, status = 'taken'
     WHERE id = $1 AND status = 'ready' AND courier_id IS NULL
       AND EXISTS (SELECT 1 FROM users WHERE id = $2 AND role = 'courier')
     RETURNING id`,
    [orderId, courierId],
  );
  // A repeated request from the same courier also counts as success (idempotency).
  if (result.rowCount === 1) return true;
  const own = await db.query(
    `SELECT 1 FROM orders WHERE id = $1 AND courier_id = $2 AND status = 'taken'`,
    [orderId, courierId],
  );
  return own.rowCount === 1;
}

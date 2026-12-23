import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Pool } from 'pg';
import { AppError } from './errors.ts';
import { createOrder, changeStatus } from './orders/service.ts';
import { claimOrder } from './orders/claimOrder.ts';

const credentials = z.object({ email: z.email(), password: z.string().min(8).max(72) });
const newOrder = z.object({
  restaurantId: z.number().int().positive(),
  address: z.string().min(5).max(200),
  items: z.array(z.object({ dishId: z.number().int().positive(), quantity: z.number().int().min(1).max(20) }))
    .min(1).refine(a => new Set(a.map(i => i.dishId)).size === a.length),
});
const id = z.coerce.number().int().positive();

export function createApp(db: Pool, secret: string) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.locals.requestId = requestId;
    res.on('finish', () => console.log(JSON.stringify({ level: 'info', requestId, method: req.method, path: req.path, status: res.statusCode })));
    next();
  });

  const auth = (req: Request, res: Response, next: NextFunction) => {
    try {
      res.locals.user = jwt.verify(req.headers.authorization?.replace('Bearer ', '') ?? '', secret);
      next();
    } catch { next(new AppError(401, 'unauthorized')); }
  };
  const only = (role: string) => (_req: Request, res: Response, next: NextFunction) =>
    next(res.locals.user.role === role ? undefined : new AppError(403, 'forbidden'));

  app.get('/health', async (_req, res) => { await db.query('SELECT 1'); res.json({ ok: true }); });

  app.post('/api/register', async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const r = await db.query(
      `INSERT INTO users (email,password_hash,role) VALUES ($1,$2,'customer') ON CONFLICT (email) DO NOTHING RETURNING id`,
      [email, await bcrypt.hash(password, 10)]);
    if (!r.rowCount) throw new AppError(409, 'email-taken');
    res.status(201).json({ id: r.rows[0].id });
  });

  app.post('/api/login', async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const u = (await db.query('SELECT id,role,password_hash FROM users WHERE email=$1', [email])).rows[0];
    if (!u || !(await bcrypt.compare(password, u.password_hash))) throw new AppError(401, 'bad-credentials');
    res.json({ token: jwt.sign({ id: u.id, role: u.role }, secret, { expiresIn: '2h' }), role: u.role });
  });

  app.get('/api/restaurants', async (_req, res) => {
    res.json((await db.query('SELECT id,name FROM restaurants ORDER BY id')).rows);
  });

  app.get('/api/dishes', async (req, res) => {
    const q = z.object({ restaurantId: id.optional(), category: id.optional(), maxPrice: id.optional(), page: id.default(1) }).parse(req.query);
    const r = await db.query(
      `SELECT id, restaurant_id AS "restaurantId", name, price_cents AS "priceCents" FROM dishes d
       WHERE ($1::int IS NULL OR restaurant_id=$1) AND ($2::int IS NULL OR price_cents<=$2)
         AND ($3::int IS NULL OR EXISTS (SELECT 1 FROM dish_categories WHERE dish_id=d.id AND category_id=$3))
       ORDER BY id LIMIT 20 OFFSET $4`,
      [q.restaurantId ?? null, q.maxPrice ?? null, q.category ?? null, (q.page - 1) * 20]);
    res.json(r.rows);
  });

  app.post('/api/dishes', auth, only('restaurant'), async (req, res) => {
    const d = z.object({ name: z.string().min(2).max(80), priceCents: z.number().int().positive() }).parse(req.body);
    const r = await db.query(
      `INSERT INTO dishes (restaurant_id,name,price_cents) SELECT id,$2,$3 FROM restaurants WHERE owner_id=$1 LIMIT 1 RETURNING id`,
      [res.locals.user.id, d.name, d.priceCents]);
    if (!r.rowCount) throw new AppError(404, 'restaurant-not-found');
    res.status(201).json({ id: r.rows[0].id });
  });

  app.get('/api/report', auth, only('admin'), async (_req, res) => {
    res.json((await db.query(
      `SELECT r.id, r.name, count(DISTINCT o.id)::int AS orders,
              coalesce(sum(i.price_cents*i.quantity) FILTER (WHERE o.status='delivered'),0)::int AS "revenueCents"
       FROM restaurants r LEFT JOIN orders o ON o.restaurant_id=r.id LEFT JOIN order_items i ON i.order_id=o.id
       GROUP BY r.id ORDER BY r.id`)).rows);
  });

  app.post('/api/orders', auth, only('customer'), async (req, res) => {
    const key = z.string().min(8).max(100).parse(req.headers['idempotency-key']);
    res.status(201).json({ id: await createOrder(db, res.locals.user.id, key, newOrder.parse(req.body)) });
  });

  app.get('/api/orders', auth, async (req, res) => {
    const page = id.default(1).parse(req.query.page);
    const { id: userId, role } = res.locals.user;
    const where: Record<string, string> = {
      customer: 'customer_id=$1',
      courier: `(courier_id=$1 OR (status='ready' AND courier_id IS NULL))`,
      restaurant: 'restaurant_id IN (SELECT id FROM restaurants WHERE owner_id=$1)',
      admin: '$1::int IS NOT NULL',
    };
    res.json((await db.query(
      `SELECT id,status,created_at AS "createdAt" FROM orders WHERE ${where[role]} ORDER BY id DESC LIMIT 20 OFFSET $2`,
      [userId, (page - 1) * 20])).rows);
  });

  app.post('/api/orders/:id/claim', auth, only('courier'), async (req, res) => {
    if (!(await claimOrder(db, id.parse(req.params.id), res.locals.user.id))) throw new AppError(409, 'order-not-free');
    res.json({ status: 'taken' });
  });

  app.post('/api/orders/:id/status', auth, async (req, res) => {
    const { status } = z.object({ status: z.enum(['cooking', 'ready', 'delivered', 'cancelled']) }).parse(req.body);
    await changeStatus(db, id.parse(req.params.id), res.locals.user, status);
    res.json({ status });
  });

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    const known = err instanceof AppError ? err : err instanceof z.ZodError ? new AppError(422, 'validation') : null;
    const status = known?.status ?? (err as { status?: number }).status ?? 500;
    if (status === 500) console.error(JSON.stringify({ level: 'error', requestId: res.locals.requestId, message: String(err) }));
    const type = known?.type ?? (status === 500 ? 'internal' : 'bad-request');
    res.status(status).type('application/problem+json').send(JSON.stringify({ type: `/problems/${type}`, title: type, status }));
  });
  return app;
}

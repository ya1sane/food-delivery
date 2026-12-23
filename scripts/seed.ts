import pg from 'pg';
import bcrypt from 'bcryptjs';
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const hash = await bcrypt.hash('password123', 10);
await db.query(`INSERT INTO users (email,password_hash,role) SELECT r||i||'@test.com',$1,r::user_role
  FROM (VALUES ('customer',260),('courier',30),('restaurant',10),('admin',1)) v(r,n), generate_series(1,n) i`, [hash]);
await db.query(`INSERT INTO restaurants (owner_id,name) SELECT id,'Ресторан '||row_number() OVER (ORDER BY id) FROM users WHERE role='restaurant' ORDER BY id;
  INSERT INTO categories (name) VALUES ('Супи'),('Піца'),('Салати'),('Напої');
  INSERT INTO dishes (restaurant_id,name,price_cents) SELECT (i-1)%10+1,(ARRAY['Суп','Піца','Салат','Напій'])[(i-1)%4+1]||' №'||i,5000+(i%20)*1000 FROM generate_series(1,200) i;
  INSERT INTO dish_categories SELECT id,(id-1)%4+1 FROM dishes;
  INSERT INTO orders (customer_id,restaurant_id,status) SELECT (i-1)%260+1,(i-1)%10+1,(ARRAY['new','cooking','ready','cancelled'])[(i/10)%4+1]::order_status FROM generate_series(1,1500) i;
  INSERT INTO order_items SELECT o.id,d.id,1,d.price_cents FROM orders o JOIN dishes d ON d.id=o.restaurant_id`);
await db.end();

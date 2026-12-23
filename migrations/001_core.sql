CREATE TYPE user_role AS ENUM ('customer','courier','restaurant','admin');
CREATE TYPE order_status AS ENUM ('new','cooking','ready','taken','delivered','cancelled');

CREATE TABLE users (
  id serial PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role user_role NOT NULL
);
CREATE TABLE restaurants (
  id serial PRIMARY KEY,
  owner_id int NOT NULL REFERENCES users(id),
  name text NOT NULL
);
CREATE TABLE dishes (
  id serial PRIMARY KEY,
  restaurant_id int NOT NULL REFERENCES restaurants(id),
  name text NOT NULL,
  price_cents int NOT NULL CHECK (price_cents > 0)
);
CREATE TABLE orders (
  id serial PRIMARY KEY,
  customer_id int NOT NULL REFERENCES users(id),
  restaurant_id int NOT NULL REFERENCES restaurants(id),
  courier_id int REFERENCES users(id),
  status order_status NOT NULL DEFAULT 'new',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('taken','delivered') OR courier_id IS NOT NULL)
);
-- many-to-many: orders <-> dishes
CREATE TABLE order_items (
  order_id int NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id int NOT NULL REFERENCES dishes(id),
  quantity int NOT NULL CHECK (quantity > 0),
  price_cents int NOT NULL CHECK (price_cents > 0),
  PRIMARY KEY (order_id, dish_id)
);
CREATE INDEX orders_free_idx ON orders (created_at) WHERE status = 'ready' AND courier_id IS NULL;

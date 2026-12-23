CREATE TABLE categories (id serial PRIMARY KEY, name text NOT NULL UNIQUE);
CREATE TABLE dish_categories (
  dish_id int REFERENCES dishes(id) ON DELETE CASCADE,
  category_id int REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (dish_id, category_id)
);
CREATE TABLE addresses (id serial PRIMARY KEY, user_id int NOT NULL REFERENCES users(id), line text NOT NULL);
ALTER TABLE orders ADD address_id int REFERENCES addresses(id), ADD idempotency_key text,
  ADD UNIQUE (customer_id, idempotency_key);
CREATE INDEX orders_customer_idx ON orders (customer_id, id DESC);

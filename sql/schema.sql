-- TutiMart database (MySQL 8)
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  role ENUM('customer','seller','admin') NOT NULL,
  name VARCHAR(100) NOT NULL,
  phone CHAR(10) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  status ENUM('active','pending','blocked') NOT NULL DEFAULT 'active',
  token_version INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sellers (
  user_id INT PRIMARY KEY,
  shop_name VARCHAR(150) NOT NULL,
  shop_address VARCHAR(300) NOT NULL,
  pincode CHAR(6) NOT NULL,
  gstin VARCHAR(15),
  upi_id VARCHAR(100),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS categories (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  active TINYINT(1) NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS products (
  id INT AUTO_INCREMENT PRIMARY KEY,
  seller_id INT NOT NULL,
  category_id INT NOT NULL,
  name VARCHAR(150) NOT NULL,
  description TEXT,
  price DECIMAL(10,2) NOT NULL,
  mrp DECIMAL(10,2),
  image_url VARCHAR(500),
  active TINYINT(1) NOT NULL DEFAULT 1,          -- seller on/off
  admin_blocked TINYINT(1) NOT NULL DEFAULT 0,   -- admin on/off
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (seller_id) REFERENCES users(id),
  FOREIGN KEY (category_id) REFERENCES categories(id),
  INDEX (category_id), INDEX (seller_id)
);

CREATE TABLE IF NOT EXISTS variants (
  id INT AUTO_INCREMENT PRIMARY KEY,
  product_id INT NOT NULL,
  size VARCHAR(20) NOT NULL,
  color VARCHAR(30) NOT NULL DEFAULT '',
  stock INT UNSIGNED NOT NULL DEFAULT 0,
  UNIQUE KEY (product_id, size, color),
  FOREIGN KEY (product_id) REFERENCES products(id)
);

CREATE TABLE IF NOT EXISTS addresses (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  name VARCHAR(100) NOT NULL,
  phone CHAR(10) NOT NULL,
  line1 VARCHAR(200) NOT NULL,
  area VARCHAR(100) NOT NULL,
  pincode CHAR(6) NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Delivery area. Add rows (from the admin panel) to extend to new places.
CREATE TABLE IF NOT EXISTS pincodes (
  pincode CHAR(6) PRIMARY KEY,
  area VARCHAR(100) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS settings (
  k VARCHAR(50) PRIMARY KEY,
  v VARCHAR(300) NOT NULL
);

-- One checkout = one payment. It is split into one order per seller.
CREATE TABLE IF NOT EXISTS checkouts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  customer_id INT NOT NULL,
  payment_method ENUM('COD','GPAY') NOT NULL,
  payment_status ENUM('COD','AWAITING','SUBMITTED','VERIFIED','REJECTED','CANCELLED') NOT NULL,
  utr CHAR(12) UNIQUE,
  items_total DECIMAL(10,2) NOT NULL,
  delivery_fee DECIMAL(10,2) NOT NULL,
  total DECIMAL(10,2) NOT NULL,
  refunded DECIMAL(10,2) NOT NULL DEFAULT 0,
  ship_name VARCHAR(100) NOT NULL,
  ship_phone CHAR(10) NOT NULL,
  ship_address VARCHAR(320) NOT NULL,
  ship_pincode CHAR(6) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (customer_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  checkout_id INT NOT NULL,
  seller_id INT NOT NULL,
  status ENUM('PLACED','CONFIRMED','PACKED','SHIPPED','DELIVERED','CANCELLED') NOT NULL DEFAULT 'PLACED',
  items_total DECIMAL(10,2) NOT NULL,
  commission_pct DECIMAL(5,2) NOT NULL,
  delivered_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (checkout_id) REFERENCES checkouts(id),
  FOREIGN KEY (seller_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS order_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  variant_id INT NOT NULL,
  product_name VARCHAR(150) NOT NULL,
  size VARCHAR(20) NOT NULL,
  color VARCHAR(30) NOT NULL,
  price DECIMAL(10,2) NOT NULL,
  qty INT UNSIGNED NOT NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (variant_id) REFERENCES variants(id)
);

CREATE TABLE IF NOT EXISTS payouts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  seller_id INT NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  note VARCHAR(200),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (seller_id) REFERENCES users(id)
);

INSERT IGNORE INTO categories (name) VALUES ('Sarees'),('Kurtis'),('Men Shirts'),('Men Trousers'),('Kids Wear'),('Nighties'),('Innerwear'),('Accessories');

-- Tuticorin (Thoothukudi) city pincodes. Verify with India Post and edit in the admin panel.
INSERT IGNORE INTO pincodes (pincode, area) VALUES
('628001','Tuticorin'),('628002','Tuticorin'),('628003','Tuticorin'),('628004','Tuticorin Harbour'),
('628005','Tuticorin'),('628006','Tuticorin'),('628007','Tuticorin'),('628008','Tuticorin');

INSERT IGNORE INTO settings (k, v) VALUES
('business_name','TutiMart'),('upi_id',''),('delivery_fee','40'),('free_delivery_above','499'),('commission_pct','10'),('support_phone','');

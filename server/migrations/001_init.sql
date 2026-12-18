-- Vorratsheld – Datenbankschema (SQLite)
-- Alle IDs sind zufällige Text-IDs, damit Export/Import und Synchronisation einfach bleiben.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  settings TEXT NOT NULL DEFAULT '{}',          -- JSON: Benachrichtigungen, Erinnerungszeit
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                           -- SHA-256 des Cookie-Tokens
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  user_agent TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE password_resets (
  id TEXT PRIMARY KEY,                           -- SHA-256 des Tokens
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_by TEXT
);

CREATE TABLE households (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  invite_code TEXT NOT NULL UNIQUE,
  settings TEXT NOT NULL DEFAULT '{}',          -- JSON: auto_add_low_stock, ai_receipts, expiry_days
  version INTEGER NOT NULL DEFAULT 1,            -- steigt bei jeder Änderung (Synchronisation)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE memberships (
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','member')),
  joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (household_id, user_id)
);
CREATE UNIQUE INDEX idx_one_household_per_user ON memberships(user_id);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '🛒',
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_categories_h ON categories(household_id);

CREATE TABLE locations (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES locations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_locations_h ON locations(household_id);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  brand TEXT,
  barcode TEXT,
  package_size REAL,                             -- z. B. 500
  package_unit TEXT,                             -- z. B. g
  unit TEXT NOT NULL DEFAULT 'Stk',              -- Zähleinheit des Bestands
  min_stock REAL NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  default_location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  image_url TEXT,
  notes TEXT,
  snoozed_until TEXT,                            -- Nachkaufempfehlung pausiert bis
  low_notified_at TEXT,                          -- letzte Push-Meldung "Bestand niedrig"
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_products_h ON products(household_id, name_norm);
CREATE UNIQUE INDEX idx_products_barcode ON products(household_id, barcode) WHERE barcode IS NOT NULL AND archived = 0;

-- Gelernte Zuordnungen "Bontext -> Produkt"
CREATE TABLE product_aliases (
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  alias_norm TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  PRIMARY KEY (household_id, alias_norm)
);

-- Bestand: eine Zeile je Produkt, Lagerort und MHD ("Charge")
CREATE TABLE stock_lots (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  quantity REAL NOT NULL CHECK (quantity >= 0),  -- negative Bestände sind ausgeschlossen
  best_before TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX idx_lots_unique ON stock_lots(product_id, location_id, IFNULL(best_before, ''));
CREATE INDEX idx_lots_h ON stock_lots(household_id);

-- Bestandsprotokoll (jede Änderung, unveränderlich)
CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('purchase','consume','remove','correction','move','discard')),
  location_id TEXT,                              -- betroffener Lagerort (bei move: Quelle)
  to_location_id TEXT,                           -- nur bei move
  quantity REAL NOT NULL,                        -- Veränderung (positiv = Zugang, negativ = Abgang; bei move positiv)
  best_before TEXT,
  unit_price REAL,
  purchase_id TEXT,
  user_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_mov_product ON stock_movements(product_id, created_at);
CREATE INDEX idx_mov_h ON stock_movements(household_id, created_at);

CREATE TABLE stores (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category_order TEXT NOT NULL DEFAULT '[]'      -- JSON-Liste von Kategorie-IDs (Laufweg im Markt)
);

CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('receipt','barcode','manual','list')),
  store_name TEXT,
  purchased_at TEXT NOT NULL,                    -- Datum (JJJJ-MM-TT)
  total REAL,
  receipt_id TEXT,
  user_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_purchases_h ON purchases(household_id, purchased_at);

CREATE TABLE purchase_items (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  household_id TEXT NOT NULL,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  raw_text TEXT,
  name TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit TEXT,
  unit_price REAL,
  total_price REAL,
  location_id TEXT,
  best_before TEXT
);
CREATE INDEX idx_pitems_product ON purchase_items(product_id);

-- Kassenbons: Entwurf nach Erkennung, bestätigt nach Buchung
CREATE TABLE receipts (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('draft','confirmed','discarded')),
  image_hash TEXT NOT NULL,                      -- SHA-256 des Fotos (Doppelerfassung)
  fingerprint TEXT,                              -- Händler+Datum+Summe+Positionen (Doppelerfassung)
  engine TEXT NOT NULL,                          -- 'ai' oder 'ocr'
  store_name TEXT,
  purchased_at TEXT,
  total REAL,
  data TEXT NOT NULL,                            -- JSON: erkannte Positionen mit Zuordnungsvorschlägen
  raw_text TEXT,
  purchase_id TEXT,
  user_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  confirmed_at TEXT
);
CREATE INDEX idx_receipts_hash ON receipts(household_id, image_hash);
CREATE INDEX idx_receipts_fp ON receipts(household_id, fingerprint);

CREATE TABLE shopping_lists (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  store_id TEXT REFERENCES stores(id) ON DELETE SET NULL,
  sort_mode TEXT NOT NULL DEFAULT 'category',    -- category | store | alpha | added
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE shopping_items (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 1 CHECK (quantity > 0),  -- benötigte Menge
  unit TEXT,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  note TEXT,
  force_buy INTEGER NOT NULL DEFAULT 0,          -- trotz Bestand vollständig kaufen
  checked INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT,
  checked_by TEXT,
  source TEXT NOT NULL DEFAULT 'manual',         -- manual | recommendation | auto | barcode | voice
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_items_list ON shopping_items(list_id);

CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  keys TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Schutz vor doppelten Buchungen: jede schreibende Anfrage trägt einen eindeutigen Schlüssel
CREATE TABLE idempotency_keys (
  key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  status INTEGER NOT NULL,
  response TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE notification_log (
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, day)
);

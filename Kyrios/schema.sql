CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, json TEXT);
CREATE TABLE IF NOT EXISTS stock(id INTEGER PRIMARY KEY, country TEXT, label TEXT, body TEXT, owner TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, buyer TEXT, country TEXT, price INTEGER, state TEXT, created INTEGER, token TEXT, code TEXT, progress INTEGER DEFAULT 0, stars INTEGER, mode TEXT, touched INTEGER DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS pending ON orders(buyer) WHERE state IN ('new','waiting');
CREATE INDEX IF NOT EXISTS queue ON orders(state,touched);

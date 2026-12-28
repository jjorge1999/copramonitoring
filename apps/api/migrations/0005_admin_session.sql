-- Jomz's signed-in setup screen: after typing the admin key once, a device
-- keeps a session token for 30 days instead of the key itself. Only the
-- SHA-256 of the token is stored. key_hash ties the session to the admin key
-- it was made with, so changing ADMIN_KEY signs every device out.
CREATE TABLE admin_session (
  token_hash TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);

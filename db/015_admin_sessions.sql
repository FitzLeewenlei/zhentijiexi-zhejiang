CREATE TABLE IF NOT EXISTS admin_sessions (
  digest BINARY(32) NOT NULL PRIMARY KEY,
  admin_id BIGINT UNSIGNED NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  KEY admin_sessions_expiry (expires_at),
  CONSTRAINT admin_session_owner_fk FOREIGN KEY (admin_id) REFERENCES admin_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4

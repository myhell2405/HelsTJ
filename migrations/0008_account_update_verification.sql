CREATE TABLE IF NOT EXISTS account_update_verifications (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  current_email_code_hash TEXT NOT NULL,
  current_email_code_salt TEXT NOT NULL,
  new_email_code_hash TEXT,
  new_email_code_salt TEXT,
  pending_username TEXT NOT NULL,
  pending_email TEXT NOT NULL,
  pending_password_hash TEXT,
  pending_password_salt TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS account_update_verifications_expiry
  ON account_update_verifications(expires_at);

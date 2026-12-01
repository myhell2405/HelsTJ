ALTER TABLE users ADD COLUMN email TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique
  ON users(email COLLATE NOCASE)
  WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS user_jobs (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  jobs_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO user_jobs (user_id, jobs_json)
SELECT users.id, shared_jobs.jobs_json
FROM users
CROSS JOIN shared_jobs
WHERE users.role = 'admin' AND users.id = (
  SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1
) AND shared_jobs.id = 1;

CREATE TABLE IF NOT EXISTS user_activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_username TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS user_activity_log_user_created
  ON user_activity_log(user_id, created_at DESC, id DESC);

INSERT INTO user_activity_log (user_id, actor_username, action, summary, created_at)
SELECT (SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1),
       actor_username, action, summary, created_at
FROM activity_log
WHERE EXISTS (SELECT 1 FROM users WHERE role = 'admin');

CREATE TABLE IF NOT EXISTS user_todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id INTEGER,
  title TEXT NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, id),
  FOREIGN KEY (user_id, parent_id) REFERENCES user_todos(user_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS user_todos_user_parent
  ON user_todos(user_id, parent_id, id);

INSERT OR IGNORE INTO user_todos (id, user_id, parent_id, title, completed, created_at)
SELECT todos.id,
       (SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1),
       todos.parent_id, todos.title, todos.completed, todos.created_at
FROM admin_todos todos
WHERE EXISTS (SELECT 1 FROM users WHERE role = 'admin');

CREATE TABLE IF NOT EXISTS user_daily_notes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note_date TEXT NOT NULL CHECK (length(note_date) = 10),
  note TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, note_date)
);

INSERT OR IGNORE INTO user_daily_notes (user_id, note_date, note, updated_at)
SELECT (SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1),
       note_date, note, updated_at
FROM admin_daily_notes
WHERE EXISTS (SELECT 1 FROM users WHERE role = 'admin');

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS password_resets_user_id ON password_resets(user_id);

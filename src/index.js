import ExcelJS from 'exceljs';

const SESSION_COOKIE = 'job_tracker_session';
const SESSION_SECONDS = 12 * 60 * 60;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 10;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_IMPORT_JSON_BYTES = 5 * 1024 * 1024;
const PASSWORD_ITERATIONS = 100000;
const STATUSES = new Set([
  'watchlist',
  'applied',
  'in_process',
  'rejected',
]);
const LEGACY_STATUS_MAP = {
  to_apply: 'watchlist',
  verify: 'in_process',
  closed: 'watchlist',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

function cookieOptions(maxAge) {
  return `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}

function parseCookie(request) {
  const cookie = (request.headers.get('Cookie') || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return cookie ? cookie.slice(SESSION_COOKIE.length + 1) : '';
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

async function digest(value) {
  const result = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(result));
}

async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2',
    hash: 'SHA-256',
    salt: new TextEncoder().encode(salt),
    iterations: PASSWORD_ITERATIONS,
  }, key, 256);
  return bytesToHex(new Uint8Array(bits));
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function readJson(request, maxBytes = MAX_BODY_BYTES) {
  const declaredLength = Number(request.headers.get('Content-Length') || 0);
  if (declaredLength > maxBytes) {
    throw new HttpError(413, 'Ukuran permintaan terlalu besar.');
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new HttpError(413, 'Ukuran permintaan terlalu besar.');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Isi permintaan bukan JSON yang valid.');
  }
}

function validateJobs(value) {
  if (!Array.isArray(value) || value.length > 2000) {
    throw new HttpError(400, 'Data lamaran harus berupa daftar maksimal 2.000 entri.');
  }
  const ids = new Set();
  return value.map((job) => {
    if (!job || typeof job !== 'object' || Array.isArray(job)) {
      throw new HttpError(400, 'Format salah: setiap lamaran harus berupa objek.');
    }
    if (!Number.isSafeInteger(job.id) || job.id < 1 || ids.has(job.id)) {
      throw new HttpError(400, 'Setiap lamaran harus memiliki ID unik yang valid.');
    }
    ids.add(job.id);
    const text = (field, maxLength, required = false) => {
      const fieldValue = job[field] ?? '';
      if (typeof fieldValue !== 'string' || fieldValue.length > maxLength) {
        throw new HttpError(400, `Nilai ${field} tidak valid.`);
      }
      if (required && !fieldValue.trim()) {
        throw new HttpError(400, `${field} wajib diisi.`);
      }
      return fieldValue;
    };
    const rawStatus = text('status', 30, true);
    const status = LEGACY_STATUS_MAP[rawStatus] || rawStatus;
    if (!STATUSES.has(status)) throw new HttpError(400, 'Status lamaran tidak dikenal.');
    const employerType = text('employerType', 20);
    if (!['', 'government', 'private'].includes(employerType)) {
      throw new HttpError(400, 'Jenis pemberi kerja harus pemerintah atau swasta.');
    }
    return {
      id: job.id,
      company: text('company', 200, true),
      role: text('role', 300, true),
      category: text('category', 100) || 'Lainnya',
      location: text('location', 150),
      sector: text('sector', 150),
      employerType,
      status,
      deadline: text('deadline', 200),
      source: text('source', 1000),
      sourceUrl: text('sourceUrl', 2000),
      applicationUrl: text('applicationUrl', 2000),
      note: text('note', 5000),
      createdAt: text('createdAt', 40),
      createdBy: text('createdBy', 32),
      appliedDate: text('appliedDate', 40),
      updated: text('updated', 40),
    };
  });
}

function normalizeJobName(value) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('id');
}

function jobIdentity(job) {
  return JSON.stringify([normalizeJobName(job.company), normalizeJobName(job.role)]);
}

function assertNoDuplicateJob(job, jobs, excludeId) {
  const identity = jobIdentity(job);
  if (jobs.some((existing) => existing.id !== excludeId && jobIdentity(existing) === identity)) {
    throw new HttpError(
      409,
      `Lowongan ${job.role} di ${job.company} sudah terdaftar. Periksa nama posisi dan perusahaan.`,
    );
  }
}

function validateOrigin(request) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) {
    throw new HttpError(403, 'Permintaan lintas situs tidak diizinkan.');
  }
}

async function getSession(request, db) {
  const rawToken = parseCookie(request);
  if (!rawToken) return null;
  const tokenHash = await digest(rawToken);
  const row = await db.prepare(
    `SELECT users.id, users.username, users.email
     FROM sessions JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND users.active = 1`,
  ).bind(tokenHash, Math.floor(Date.now() / 1000)).first();
  return row || null;
}

async function requireSession(request, env) {
  const session = await getSession(request, env.DB);
  if (!session) throw new HttpError(401, 'Sesi login berakhir. Silakan masuk kembali.');
  return session;
}

function getJakartaDates() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const today = `${values.year}-${values.month}-${values.day}`;
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  return { today, yesterday };
}

async function getDailyNotes(db, userId, month) {
  const { today, yesterday } = getJakartaDates();
  const selectedMonth = month || today.slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth)) {
    throw new HttpError(400, 'Bulan diary tidak valid.');
  }
  const [year, monthNumber] = selectedMonth.split('-').map(Number);
  const monthStart = `${selectedMonth}-01`;
  const monthEnd = new Date(Date.UTC(year, monthNumber, 1)).toISOString().slice(0, 10);
  const result = await db.prepare(
    'SELECT note_date, note, updated_at FROM user_daily_notes WHERE user_id = ? AND note_date >= ? AND note_date < ? ORDER BY note_date ASC',
  ).bind(userId, monthStart, monthEnd).all();
  return { todayDate: today, yesterdayDate: yesterday, notes: result.results };
}

async function checkLoginRateLimit(db, ip) {
  const now = Date.now();
  const existing = await db.prepare(
    'SELECT window_started_at, attempt_count FROM login_attempts WHERE ip_address = ?',
  ).bind(ip).first();
  if (!existing || existing.window_started_at + LOGIN_WINDOW_MS <= now) {
    await db.prepare(
      `INSERT INTO login_attempts (ip_address, window_started_at, attempt_count) VALUES (?, ?, 0)
       ON CONFLICT(ip_address) DO UPDATE SET window_started_at = excluded.window_started_at, attempt_count = 0`,
    ).bind(ip, now).run();
    return 0;
  }
  return existing.attempt_count;
}

async function handleLogin(request, env) {
  validateOrigin(request);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const attempts = await checkLoginRateLimit(env.DB, ip);
  if (attempts >= MAX_LOGIN_ATTEMPTS) {
    return json({ error: 'Terlalu banyak percobaan. Coba lagi 15 menit kemudian.' }, 429);
  }
  const credentials = await readJson(request);
  const username = typeof credentials?.identifier === 'string'
    ? credentials.identifier.trim()
    : (typeof credentials?.username === 'string' ? credentials.username.trim() : '');
  const password = typeof credentials?.password === 'string' ? credentials.password : '';
  const user = await env.DB.prepare(
    'SELECT id, username, password_hash, salt FROM users WHERE (username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE) AND active = 1',
  ).bind(username, username).first();
  const suppliedHash = user ? await passwordHash(password, user.salt) : await passwordHash(password, 'job-tracker-invalid-user');
  if (!user || !constantTimeEqual(suppliedHash, user.password_hash)) {
    await env.DB.prepare(
      'UPDATE login_attempts SET attempt_count = attempt_count + 1 WHERE ip_address = ?',
    ).bind(ip).run();
    return json({ error: 'Nama pengguna atau kata sandi salah.' }, 401);
  }

  await env.DB.prepare('DELETE FROM login_attempts WHERE ip_address = ?').bind(ip).run();
  const rawToken = randomHex(32);
  const tokenHash = await digest(rawToken);
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  await env.DB.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
  ).bind(tokenHash, user.id, expiresAt).run();
  return json({ ok: true }, 200, {
    'Set-Cookie': `${SESSION_COOKIE}=${rawToken}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}`,
  });
}

function validateAccountCredentials(body) {
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) {
    throw new HttpError(400, 'Username harus 3–32 karakter: huruf, angka, titik, garis bawah, atau strip.');
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'Alamat email tidak valid.');
  }
  if (password.length < 6) {
    throw new HttpError(400, 'Kata sandi terlalu pendek. Minimal 6 karakter.');
  }
  if (password.length > 256) {
    throw new HttpError(400, 'Kata sandi terlalu panjang. Maksimal 256 karakter.');
  }
  return { username, email, password };
}

async function handleRegister(request, env) {
  validateOrigin(request);
  const { username, email, password } = validateAccountCredentials(await readJson(request));
  const salt = randomHex(16);
  const hash = await passwordHash(password, salt);
  try {
    const result = await env.DB.prepare(
      'INSERT INTO users (username, email, password_hash, salt, role, active) VALUES (?, ?, ?, ?, ?, 1)',
    ).bind(username, email, hash, salt, 'user').run();
    if (!result.meta.last_row_id) throw new Error('Database did not return the new account ID.');
  } catch (error) {
    if (String(error.message).includes('UNIQUE constraint failed')) {
      throw new HttpError(409, 'Akun sudah terdaftar. Coba username atau email lain.');
    }
    throw error;
  }
  return json({ ok: true }, 201);
}

async function sendPasswordResetEmail(env, email, resetUrl) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    throw new HttpError(503, 'Layanan email belum dikonfigurasi. Hubungi pengelola aplikasi.');
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [email],
      subject: 'Reset kata sandi HelsTJ',
      text: `Gunakan tautan berikut untuk membuat kata sandi baru. Tautan berlaku selama satu jam:\n\n${resetUrl}\n\nJika Anda tidak meminta reset kata sandi, abaikan email ini.`,
    }),
  });
  if (!response.ok) {
    console.error('Resend menolak email reset kata sandi:', response.status);
    throw new HttpError(502, 'Email reset gagal dikirim. Coba lagi nanti.');
  }
}

function maskEmail(email) {
  const [name, domain] = email.split('@');
  return `${name.slice(0, 1)}***@${domain}`;
}

function createVerificationCode() {
  return String(Number.parseInt(randomHex(4), 16) % 1000000).padStart(6, '0');
}

async function sendAccountUpdateCode(env, email, code, isNewEmail) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    throw new HttpError(503, 'Layanan email belum dikonfigurasi. Hubungi pengelola aplikasi.');
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [email],
      subject: 'Verifikasi perubahan akun HelsTJ',
      text: `Kode verifikasi untuk ${isNewEmail ? 'alamat email baru' : 'akun HelsTJ'} Anda adalah ${code}. Kode berlaku selama 15 menit. Jika Anda tidak meminta perubahan akun, abaikan email ini.`,
    }),
  });
  if (!response.ok) {
    console.error('Resend menolak kode verifikasi perubahan akun:', response.status);
    throw new HttpError(502, 'Email verifikasi gagal dikirim. Coba lagi nanti.');
  }
}

async function handleRequestAccountUpdate(request, env, session) {
  validateOrigin(request);
  const body = await readJson(request);
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
  if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) {
    throw new HttpError(400, 'Username harus 3–32 karakter: huruf, angka, titik, garis bawah, atau strip.');
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'Alamat email tidak valid.');
  }
  if (newPassword && newPassword.length < 6) {
    throw new HttpError(400, 'Kata sandi terlalu pendek. Minimal 6 karakter.');
  }
  if (newPassword.length > 256) {
    throw new HttpError(400, 'Kata sandi terlalu panjang. Maksimal 256 karakter.');
  }

  const user = await env.DB.prepare(
    'SELECT username, email FROM users WHERE id = ? AND active = 1',
  ).bind(session.id).first();
  if (!user) throw new HttpError(401, 'Sesi login berakhir. Silakan masuk kembali.');
  const emailChanged = email.toLowerCase() !== (user.email || '').toLowerCase();
  const passwordChanged = Boolean(newPassword);
  if (username === user.username && !emailChanged && !passwordChanged) {
    throw new HttpError(400, 'Tidak ada perubahan akun untuk disimpan.');
  }
  if (!user.email && !emailChanged && passwordChanged) {
    throw new HttpError(400, 'Tambahkan email pemulihan terlebih dahulu untuk memverifikasi perubahan akun.');
  }
  if (username !== user.username) {
    const usernameConflict = await env.DB.prepare(
      'SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id != ?',
    ).bind(username, session.id).first();
    if (usernameConflict) throw new HttpError(409, 'Username sudah digunakan.');
  }
  if (emailChanged) {
    const emailConflict = await env.DB.prepare(
      'SELECT id FROM users WHERE email = ? COLLATE NOCASE AND id != ?',
    ).bind(email, session.id).first();
    if (emailConflict) throw new HttpError(409, 'Email sudah digunakan.');
  }

  const now = Math.floor(Date.now() / 1000);
  const recent = await env.DB.prepare(
    'SELECT created_at FROM account_update_verifications WHERE user_id = ?',
  ).bind(session.id).first();
  if (recent && recent.created_at + 60 > now) {
    throw new HttpError(429, 'Tunggu sebentar sebelum meminta kode verifikasi baru.');
  }

  const currentCode = createVerificationCode();
  const currentCodeSalt = randomHex(16);
  const currentCodeHash = await digest(`${currentCodeSalt}:${currentCode}`);
  const requiresNewEmailCode = Boolean(user.email && emailChanged);
  const newEmailCode = requiresNewEmailCode ? createVerificationCode() : null;
  const newEmailCodeSalt = newEmailCode ? randomHex(16) : null;
  const newEmailCodeHash = newEmailCode
    ? await digest(`${newEmailCodeSalt}:${newEmailCode}`)
    : null;
  const passwordSalt = passwordChanged ? randomHex(16) : null;
  const pendingPasswordHash = passwordChanged
    ? await passwordHash(newPassword, passwordSalt)
    : null;
  const verificationEmail = user.email || email;

  await env.DB.batch([
    env.DB.prepare('DELETE FROM account_update_verifications WHERE user_id = ?').bind(session.id),
    env.DB.prepare(
      `INSERT INTO account_update_verifications (
        user_id, current_email_code_hash, current_email_code_salt,
        new_email_code_hash, new_email_code_salt,
        pending_username, pending_email, pending_password_hash, pending_password_salt,
        attempt_count, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    ).bind(
      session.id,
      currentCodeHash,
      currentCodeSalt,
      newEmailCodeHash,
      newEmailCodeSalt,
      username,
      email,
      pendingPasswordHash,
      passwordSalt,
      now + 900,
      now,
    ),
  ]);
  try {
    await sendAccountUpdateCode(env, verificationEmail, currentCode, false);
    if (newEmailCode) await sendAccountUpdateCode(env, email, newEmailCode, true);
  } catch (error) {
    await env.DB.prepare(
      'DELETE FROM account_update_verifications WHERE user_id = ?',
    ).bind(session.id).run();
    throw error;
  }

  return json({
    ok: true,
    verificationEmail: maskEmail(verificationEmail),
    verificationLabel: user.email ? 'email akun' : 'email baru',
    newEmailVerificationRequired: requiresNewEmailCode,
    newEmailVerification: requiresNewEmailCode ? maskEmail(email) : null,
    passwordChangePending: passwordChanged,
  });
}

async function handleResendAccountUpdateCode(request, env, session) {
  validateOrigin(request);
  const pending = await env.DB.prepare(
    `SELECT pending_email, pending_password_hash, created_at
     FROM account_update_verifications WHERE user_id = ?`,
  ).bind(session.id).first();
  if (!pending) throw new HttpError(400, 'Tidak ada perubahan akun yang menunggu verifikasi.');
  const now = Math.floor(Date.now() / 1000);
  if (pending.created_at + 60 > now) {
    throw new HttpError(429, 'Tunggu satu menit sebelum meminta kode verifikasi baru.');
  }
  const user = await env.DB.prepare(
    'SELECT email FROM users WHERE id = ? AND active = 1',
  ).bind(session.id).first();
  if (!user) throw new HttpError(401, 'Sesi login berakhir. Silakan masuk kembali.');

  const verificationEmail = user.email || pending.pending_email;
  const requiresNewEmailCode = Boolean(
    user.email && pending.pending_email.toLowerCase() !== user.email.toLowerCase(),
  );
  const currentCode = createVerificationCode();
  const currentCodeSalt = randomHex(16);
  const currentCodeHash = await digest(`${currentCodeSalt}:${currentCode}`);
  const newEmailCode = requiresNewEmailCode ? createVerificationCode() : null;
  const newEmailCodeSalt = newEmailCode ? randomHex(16) : null;
  const newEmailCodeHash = newEmailCode
    ? await digest(`${newEmailCodeSalt}:${newEmailCode}`)
    : null;
  await env.DB.prepare(
    `UPDATE account_update_verifications
     SET current_email_code_hash = ?, current_email_code_salt = ?,
         new_email_code_hash = ?, new_email_code_salt = ?,
         attempt_count = 0, expires_at = ?, created_at = ?
     WHERE user_id = ?`,
  ).bind(
    currentCodeHash,
    currentCodeSalt,
    newEmailCodeHash,
    newEmailCodeSalt,
    now + 900,
    now,
    session.id,
  ).run();
  await sendAccountUpdateCode(env, verificationEmail, currentCode, false);
  if (newEmailCode) {
    await sendAccountUpdateCode(env, pending.pending_email, newEmailCode, true);
  }

  return json({
    ok: true,
    verificationEmail: maskEmail(verificationEmail),
    verificationLabel: user.email ? 'email akun' : 'email baru',
    newEmailVerificationRequired: requiresNewEmailCode,
    newEmailVerification: requiresNewEmailCode ? maskEmail(pending.pending_email) : null,
    passwordChangePending: Boolean(pending.pending_password_hash),
  });
}

async function handleVerifyAccountUpdate(request, env, session) {
  validateOrigin(request);
  const body = await readJson(request);
  const currentCode = typeof body?.currentCode === 'string' ? body.currentCode : '';
  const newEmailCode = typeof body?.newEmailCode === 'string' ? body.newEmailCode : '';
  const pending = await env.DB.prepare(
    `SELECT current_email_code_hash, current_email_code_salt,
            new_email_code_hash, new_email_code_salt,
            pending_username, pending_email, pending_password_hash, pending_password_salt,
            attempt_count, expires_at
     FROM account_update_verifications WHERE user_id = ?`,
  ).bind(session.id).first();
  const now = Math.floor(Date.now() / 1000);
  if (!pending || pending.expires_at <= now) {
    throw new HttpError(400, 'Kode verifikasi tidak valid atau sudah kedaluwarsa. Minta kode baru.');
  }
  if (pending.attempt_count >= 5) {
    throw new HttpError(429, 'Batas percobaan kode tercapai. Minta kode verifikasi baru.');
  }

  const currentCodeHash = /^\d{6}$/.test(currentCode)
    ? await digest(`${pending.current_email_code_salt}:${currentCode}`)
    : '';
  const newEmailCodeHash = pending.new_email_code_hash && /^\d{6}$/.test(newEmailCode)
    ? await digest(`${pending.new_email_code_salt}:${newEmailCode}`)
    : '';
  const currentCodeValid = constantTimeEqual(currentCodeHash, pending.current_email_code_hash);
  const newEmailCodeValid = !pending.new_email_code_hash
    || constantTimeEqual(newEmailCodeHash, pending.new_email_code_hash);
  if (!currentCodeValid || !newEmailCodeValid) {
    const attempts = pending.attempt_count + 1;
    if (attempts >= 5) {
      await env.DB.prepare(
        'UPDATE account_update_verifications SET attempt_count = ? WHERE user_id = ?',
      ).bind(attempts, session.id).run();
      throw new HttpError(429, 'Batas percobaan kode tercapai. Minta kode verifikasi baru.');
    }
    await env.DB.prepare(
      'UPDATE account_update_verifications SET attempt_count = ? WHERE user_id = ?',
    ).bind(attempts, session.id).run();
    throw new HttpError(400, 'Kode verifikasi salah. Periksa kembali email Anda.');
  }

  const currentTokenHash = await digest(parseCookie(request));
  const statements = [
    env.DB.prepare(
      `UPDATE users
       SET username = ?, email = ?,
           password_hash = COALESCE(?, password_hash),
           salt = COALESCE(?, salt)
       WHERE id = ?`,
    ).bind(
      pending.pending_username,
      pending.pending_email,
      pending.pending_password_hash,
      pending.pending_password_salt,
      session.id,
    ),
  ];
  if (pending.pending_password_hash) {
    statements.push(
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
        .bind(session.id, currentTokenHash),
    );
  }
  statements.push(
    env.DB.prepare('DELETE FROM account_update_verifications WHERE user_id = ?')
      .bind(session.id),
  );
  try {
    await env.DB.batch(statements);
  } catch (error) {
    if (String(error.message).includes('UNIQUE constraint failed')) {
      await env.DB.prepare(
        'DELETE FROM account_update_verifications WHERE user_id = ?',
      ).bind(session.id).run();
      throw new HttpError(409, 'Username atau email sudah digunakan. Periksa kembali perubahan Anda.');
    }
    throw error;
  }

  return json({
    ok: true,
    username: pending.pending_username,
    email: pending.pending_email,
  });
}

async function handleForgotPassword(request, env) {
  validateOrigin(request);
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    throw new HttpError(503, 'Layanan email belum dikonfigurasi. Hubungi pengelola aplikasi.');
  }
  const body = await readJson(request);
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'Alamat email tidak valid.');
  }
  const user = await env.DB.prepare(
    'SELECT id, email FROM users WHERE email = ? COLLATE NOCASE AND active = 1',
  ).bind(email).first();
  if (!user) return json({ ok: true });

  const now = Math.floor(Date.now() / 1000);
  const recent = await env.DB.prepare(
    'SELECT created_at FROM password_resets WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
  ).bind(user.id).first();
  if (recent && recent.created_at + 60 > now) return json({ ok: true });

  const token = randomHex(32);
  const tokenHash = await digest(token);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(user.id),
    env.DB.prepare(
      'INSERT INTO password_resets (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    ).bind(tokenHash, user.id, now + 3600, now),
  ]);
  const resetUrl = new URL(`/reset-password?token=${encodeURIComponent(token)}`, request.url).href;
  try {
    await sendPasswordResetEmail(env, user.email, resetUrl);
  } catch (error) {
    await env.DB.prepare('DELETE FROM password_resets WHERE token_hash = ?').bind(tokenHash).run();
    throw error;
  }
  return json({ ok: true });
}

async function handleResetPassword(request, env) {
  validateOrigin(request);
  const body = await readJson(request);
  const token = typeof body?.token === 'string' ? body.token : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!/^[a-f0-9]{64}$/.test(token)) throw new HttpError(400, 'Tautan reset tidak valid atau sudah kedaluwarsa.');
  if (password.length < 6) {
    throw new HttpError(400, 'Kata sandi terlalu pendek. Minimal 6 karakter.');
  }
  if (password.length > 256) {
    throw new HttpError(400, 'Kata sandi terlalu panjang. Maksimal 256 karakter.');
  }
  const tokenHash = await digest(token);
  const reset = await env.DB.prepare(
    'SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > ?',
  ).bind(tokenHash, Math.floor(Date.now() / 1000)).first();
  if (!reset) throw new HttpError(400, 'Tautan reset tidak valid atau sudah kedaluwarsa.');

  const salt = randomHex(16);
  const hash = await passwordHash(password, salt);
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').bind(hash, salt, reset.user_id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(reset.user_id),
    env.DB.prepare('DELETE FROM password_resets WHERE token_hash = ?').bind(tokenHash),
  ]);
  return json({ ok: true });
}

const FIELD_SYNONYMS = {
  company: ['company', 'perusahaan', 'namaperusahaan', 'companyname', 'instansi', 'organisasi', 'namaorganisasi'],
  role: ['role', 'posisi', 'jabatan', 'jobtitle', 'title', 'pekerjaan', 'posisijob', 'lowongan', 'posisipekerjaan'],
  category: ['category', 'kategori', 'bidang', 'divisi', 'departemen'],
  location: ['location', 'lokasi', 'wilayah', 'area'],
  sector: ['sector', 'sektor', 'sektorpekerjaan', 'industri', 'industry'],
  employerType: ['employertype', 'pemerintahswasta', 'tipeperusahaan', 'jenispemberikerja', 'instansi'],
  status: ['status', 'statuslamaran', 'state'],
  deadline: ['deadline', 'tenggat', 'bataswaktu', 'duedate'],
  source: ['source', 'sumber', 'namasumber', 'platform', 'infodari'],
  sourceUrl: ['sourceurl', 'urlsumber', 'linksumber', 'websumber'],
  applicationUrl: ['applicationurl', 'urllamaran', 'linklamaran', 'linklamar', 'formlamaran', 'link'],
  note: ['note', 'notes', 'catatan', 'keterangan', 'deskripsi', 'description'],
  appliedDate: ['applieddate', 'tanggallamaran', 'tanggallamar', 'appliedat', 'tglkirim'],
  createdAt: ['createdat', 'waktuditambahkan', 'tanggaldibuat', 'createdtime'],
  createdBy: ['createdby', 'ditambahkanoleh', 'pembuat', 'penambah', 'creator'],
};

function normalizeHeader(h) {
  return String(h || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalizeStatus(val) {
  const v = String(val || '').trim().toLowerCase();
  if (['to_apply', 'akan dilamar', 'belum dilamar', 'rencana', 'to apply', 'pantauan', 'bookmark', 'simpan'].some((x) => v.includes(x))) return 'watchlist';
  if (['in_process', 'sedang diproses', 'in process', 'proses', 'interview', 'tahap seleksi', 'test', 'tes', 'screening'].some((x) => v.includes(x))) return 'in_process';
  if (['rejected', 'ditolak', 'tidak lolos', 'gagal', 'not selected'].some((x) => v.includes(x))) return 'rejected';
  if (['verify', 'perlu verifikasi', 'verifikasi'].some((x) => v.includes(x))) return 'in_process';
  if (['applied', 'sudah dilamar', 'dilamar', 'sent', 'terkirim'].some((x) => v.includes(x))) return 'applied';
  return 'watchlist';
}

function normalizeEmployerType(val) {
  const v = String(val || '').trim().toLowerCase();
  if (['government', 'pemerintah', 'bumn', 'negeri', 'gov', 'asn', 'pns'].some((x) => v.includes(x))) return 'government';
  if (['private', 'swasta'].some((x) => v.includes(x))) return 'private';
  return '';
}

function parseCsv(text) {
  const lines = [];
  let row = [''];
  let inQuotes = false;
  const firstLineEnd = text.indexOf('\n');
  const firstLine = firstLineEnd === -1 ? text : text.slice(0, firstLineEnd);
  const delimiter = (firstLine.split(';').length > firstLine.split(',').length) ? ';' : ',';

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (c === '"') {
        if (next === '"') {
          row[row.length - 1] += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        row[row.length - 1] += c;
      }
    } else {
      if (c === '"') {
        inQuotes = true;
      } else if (c === delimiter) {
        row.push('');
      } else if (c === '\r') {
        if (next === '\n') i++;
        lines.push(row);
        row = [''];
      } else if (c === '\n') {
        lines.push(row);
        row = [''];
      } else {
        row[row.length - 1] += c;
      }
    }
  }
  if (row.length > 1 || (row.length === 1 && row[0] !== '')) {
    lines.push(row);
  }
  return lines;
}

function parseMatrixToJobs(matrix) {
  if (!Array.isArray(matrix) || matrix.length < 2) {
    return { jobs: [], totalRows: 0, skippedRows: 0 };
  }
  let headerIndex = -1;
  for (let i = 0; i < Math.min(10, matrix.length); i++) {
    if (matrix[i].filter(Boolean).length >= 2) {
      headerIndex = i;
      break;
    }
  }
  if (headerIndex === -1) {
    return { jobs: [], totalRows: 0, skippedRows: 0 };
  }

  const rawHeaders = matrix[headerIndex].map((h) => normalizeHeader(h));
  const colIndexToField = {};
  rawHeaders.forEach((normH, idx) => {
    for (const [field, synonyms] of Object.entries(FIELD_SYNONYMS)) {
      if (synonyms.includes(normH) && !Object.values(colIndexToField).includes(field)) {
        colIndexToField[idx] = field;
        break;
      }
    }
  });

  const jobs = [];
  let skippedRows = 0;
  const totalRows = matrix.length - (headerIndex + 1);

  for (let r = headerIndex + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || row.every((cell) => !cell || !String(cell).trim())) {
      continue;
    }
    const rowObj = {};
    row.forEach((cell, idx) => {
      const field = colIndexToField[idx];
      if (field) rowObj[field] = cell;
    });

    const company = String(rowObj.company || '').trim();
    const role = String(rowObj.role || '').trim();
    if (!company || !role) {
      skippedRows++;
      continue;
    }

    const hasExplicitCategory = Boolean(rowObj.category && String(rowObj.category).trim());
    const hasExplicitLocation = Boolean(rowObj.location && String(rowObj.location).trim());
    const hasExplicitStatus = Boolean(rowObj.status && String(rowObj.status).trim());

    jobs.push({
      company,
      role,
      category: String(rowObj.category || '').trim() || 'Lainnya',
      location: String(rowObj.location || '').trim() || 'Jabodetabek',
      sector: String(rowObj.sector || '').trim(),
      employerType: normalizeEmployerType(rowObj.employerType),
      status: normalizeStatus(rowObj.status),
      deadline: String(rowObj.deadline || '').trim(),
      source: String(rowObj.source || '').trim(),
      sourceUrl: String(rowObj.sourceUrl || '').trim(),
      applicationUrl: String(rowObj.applicationUrl || '').trim(),
      note: String(rowObj.note || '').trim(),
      appliedDate: String(rowObj.appliedDate || '').trim(),
      createdAt: String(rowObj.createdAt || '').trim(),
      createdBy: String(rowObj.createdBy || '').trim(),
      hasExplicitCategory,
      hasExplicitLocation,
      hasExplicitStatus,
    });
  }

  return { jobs, totalRows, skippedRows };
}

async function parseExcelOrCsvBuffer(buffer, fileName = '') {
  const isCsv = fileName.toLowerCase().endsWith('.csv')
    || (buffer.length > 0 && buffer[0] !== 0x50 && buffer[1] !== 0x4b);
  if (isCsv) {
    let text = buffer.toString('utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const matrix = parseCsv(text);
    return parseMatrixToJobs(matrix);
  }

  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      throw new HttpError(400, 'File Excel tidak memiliki lembar kerja (worksheet).');
    }
    const matrix = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const rowValues = [];
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        let val = cell.value;
        if (val && typeof val === 'object') {
          if (val.text) val = val.text;
          else if (val.result) val = val.result;
          else if (val instanceof Date) val = val.toISOString().slice(0, 10);
          else val = cell.text || '';
        }
        rowValues[colNumber - 1] = val !== undefined && val !== null ? String(val).trim() : '';
      });
      matrix.push(rowValues);
    });
    return parseMatrixToJobs(matrix);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    try {
      let text = buffer.toString('utf8');
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      const matrix = parseCsv(text);
      if (matrix.length > 1) {
        return parseMatrixToJobs(matrix);
      }
    } catch {}
    throw new HttpError(400, 'Format file Excel tidak valid atau rusak. Pastikan file berformat .xlsx atau .csv.');
  }
}

async function exportXlsx(request) {
  const body = await readJson(request);
  const jobs = validateJobs(body?.jobs);
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Job Tracker');
  worksheet.columns = [
    { header: 'ID', key: 'id', width: 10 },
    { header: 'Perusahaan', key: 'company', width: 28 },
    { header: 'Posisi', key: 'role', width: 36 },
    { header: 'Kategori', key: 'category', width: 24 },
    { header: 'Waktu Ditambahkan', key: 'createdAt', width: 24 },
    { header: 'Ditambahkan Oleh', key: 'createdBy', width: 22 },
    { header: 'Sektor', key: 'sector', width: 22 },
    { header: 'Pemerintah/Swasta', key: 'employerType', width: 22 },
    { header: 'Status', key: 'status', width: 20 },
    { header: 'Tanggal Lamaran', key: 'appliedDate', width: 18 },
    { header: 'Tenggat', key: 'deadline', width: 24 },
    { header: 'Sumber', key: 'source', width: 24 },
    { header: 'URL Sumber', key: 'sourceUrl', width: 40 },
    { header: 'URL Lamaran', key: 'applicationUrl', width: 40 },
    { header: 'Catatan', key: 'note', width: 48 },
    { header: 'Lokasi', key: 'location', width: 24 },
  ];
  worksheet.addRows(jobs);
  worksheet.getRow(1).font = { bold: true };
  const file = await workbook.xlsx.writeBuffer();
  return new Response(Buffer.from(file), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="helmy-job-tracker.xlsx"',
      'Cache-Control': 'no-store',
    },
  });
}

async function route(request, env) {
  const url = new URL(request.url);
  const { pathname } = url;

  if (request.method === 'GET' && ['/login', '/login/', '/login.html'].includes(pathname)) {
    return env.ASSETS.fetch(new Request(new URL('/login/', request.url), request));
  }

  if (pathname === '/api/session' && request.method === 'GET') {
    const session = await getSession(request, env.DB);
    return json({ authenticated: Boolean(session) });
  }
  if (pathname === '/api/login' && request.method === 'POST') {
    return handleLogin(request, env);
  }
  if (pathname === '/api/register' && request.method === 'POST') {
    return handleRegister(request, env);
  }
  if (pathname === '/api/forgot-password' && request.method === 'POST') {
    return handleForgotPassword(request, env);
  }
  if (pathname === '/api/reset-password' && request.method === 'POST') {
    return handleResetPassword(request, env);
  }

  if (request.method === 'GET' && pathname === '/helmy_job_tracker.html') {
    return Response.redirect(new URL('/', request.url), 302);
  }
  if (request.method === 'GET' && !pathname.startsWith('/api/')) {
    return env.ASSETS.fetch(request);
  }

  const session = await getSession(request, env.DB);
  if (!session) {
    return json({ error: 'Sesi login berakhir. Silakan masuk kembali.' }, 401);
  }

  if (pathname === '/api/logout' && request.method === 'POST') {
    validateOrigin(request);
    const tokenHash = await digest(parseCookie(request));
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return json({ ok: true }, 200, { 'Set-Cookie': cookieOptions(0) });
  }
  if (pathname === '/api/config' && request.method === 'GET') {
    return json({
      googleClientId: env.GOOGLE_CLIENT_ID || '',
      currentUser: { id: session.id, username: session.username, email: session.email },
    });
  }
  if (pathname === '/api/account/verification' && request.method === 'POST') {
    return handleRequestAccountUpdate(request, env, session);
  }
  if (pathname === '/api/account/verification/resend' && request.method === 'POST') {
    return handleResendAccountUpdateCode(request, env, session);
  }
  if (pathname === '/api/account/verify' && request.method === 'POST') {
    return handleVerifyAccountUpdate(request, env, session);
  }
  if (pathname === '/api/jobs' && request.method === 'GET') {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO user_jobs (user_id, jobs_json) VALUES (?, ?)',
    ).bind(session.id, '[]').run();
    const stored = await env.DB.prepare(
      'SELECT jobs_json FROM user_jobs WHERE user_id = ?',
    ).bind(session.id).first();
    let jobs;
    try {
      jobs = validateJobs(JSON.parse(stored.jobs_json));
    } catch (error) {
      console.error('Data tracker akun tidak valid:', error);
      throw new HttpError(500, 'Data tracker tersimpan tetapi tidak dapat dibaca.');
    }
    return json({ jobs, initialized: true });
  }
  if (pathname === '/api/todos' && request.method === 'GET') {
    const result = await env.DB.prepare(
      'SELECT id, parent_id, title, completed, created_at FROM user_todos WHERE user_id = ? ORDER BY id',
    ).bind(session.id).all();
    return json({ todos: result.results });
  }
  if (pathname === '/api/todos' && request.method === 'POST') {
    validateOrigin(request);
    const body = await readJson(request);
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    if (!title || title.length > 300) {
      throw new HttpError(400, 'Judul tugas wajib diisi dan maksimal 300 karakter.');
    }
    const parentId = body?.parentId === undefined || body.parentId === null || body.parentId === ''
      ? null
      : body.parentId;
    if (parentId !== null) {
      if (!Number.isSafeInteger(parentId) || parentId < 1) {
        throw new HttpError(400, 'Induk tugas tidak valid.');
      }
      const parent = await env.DB.prepare(
        'SELECT id, parent_id, completed FROM user_todos WHERE id = ? AND user_id = ?',
      )
        .bind(parentId, session.id)
        .first();
      if (!parent) throw new HttpError(404, 'Induk tugas tidak ditemukan.');
      if (parent.parent_id !== null || parent.completed) {
        throw new HttpError(400, 'Subtugas hanya bisa ditambahkan ke tugas utama yang belum selesai.');
      }
    }
    const result = await env.DB.prepare(
      'INSERT INTO user_todos (user_id, parent_id, title) VALUES (?, ?, ?)',
    ).bind(session.id, parentId, title).run();
    return json({
      ok: true,
      todo: { id: result.meta.last_row_id, parent_id: parentId, title, completed: 0 },
    }, 201);
  }
  if (pathname === '/api/todos' && request.method === 'DELETE') {
    validateOrigin(request);
    await env.DB.prepare('DELETE FROM user_todos WHERE user_id = ?').bind(session.id).run();
    return json({ ok: true });
  }
  const todoMatch = pathname.match(/^\/api\/todos\/(\d+)$/);
  if (todoMatch && request.method === 'PATCH') {
    validateOrigin(request);
    const todoId = Number(todoMatch[1]);
    if (!Number.isSafeInteger(todoId) || todoId < 1) {
      throw new HttpError(400, 'ID tugas tidak valid.');
    }
    const body = await readJson(request);
    const updates = [];
    const values = [];
    if (Object.hasOwn(body || {}, 'completed')) {
      if (typeof body.completed !== 'boolean') {
        throw new HttpError(400, 'Status tugas tidak valid.');
      }
      updates.push('completed = ?');
      values.push(body.completed ? 1 : 0);
    }
    if (Object.hasOwn(body || {}, 'title')) {
      if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 300) {
        throw new HttpError(400, 'Judul tugas wajib diisi dan maksimal 300 karakter.');
      }
      updates.push('title = ?');
      values.push(body.title.trim());
    }
    if (!updates.length) throw new HttpError(400, 'Tidak ada perubahan tugas.');
    values.push(todoId, session.id);
    const result = await env.DB.prepare(
      `UPDATE user_todos SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`,
    ).bind(...values).run();
    if (!result.meta.changes) throw new HttpError(404, 'Tugas tidak ditemukan.');
    return json({ ok: true });
  }
  if (todoMatch && request.method === 'DELETE') {
    validateOrigin(request);
    const todoId = Number(todoMatch[1]);
    if (!Number.isSafeInteger(todoId) || todoId < 1) {
      throw new HttpError(400, 'ID tugas tidak valid.');
    }
    const result = await env.DB.prepare(
      `WITH RECURSIVE descendants(id) AS (
         SELECT id FROM user_todos WHERE id = ? AND user_id = ?
         UNION ALL
         SELECT todos.id FROM user_todos todos
         JOIN descendants ON todos.parent_id = descendants.id
         WHERE todos.user_id = ?
       )
       DELETE FROM user_todos WHERE user_id = ? AND id IN (SELECT id FROM descendants)`,
    ).bind(todoId, session.id, session.id, session.id).run();
    if (!result.meta.changes) throw new HttpError(404, 'Tugas tidak ditemukan.');
    return json({ ok: true });
  }
  if (pathname === '/api/daily-notes' && request.method === 'GET') {
    return json(await getDailyNotes(env.DB, session.id, url.searchParams.get('month')));
  }
  if (pathname === '/api/daily-notes' && request.method === 'PUT') {
    validateOrigin(request);
    const body = await readJson(request);
    if (typeof body?.note !== 'string' || body.note.length > 10000) {
      throw new HttpError(400, 'Catatan wajib berupa teks maksimal 10.000 karakter.');
    }
    const { today } = getJakartaDates();
    await env.DB.prepare(
      `INSERT INTO user_daily_notes (user_id, note_date, note, updated_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id, note_date) DO UPDATE SET note = excluded.note, updated_at = CURRENT_TIMESTAMP`,
    ).bind(session.id, today, body.note.trim()).run();
    return json({ ok: true, ...(await getDailyNotes(env.DB, session.id)) });
  }
  if (pathname === '/api/ai-prompt' && request.method === 'GET') {
    const result = await env.DB.prepare(
      'SELECT prompt FROM user_ai_prompts WHERE user_id = ?',
    ).bind(session.id).first();
    return json({ prompt: result?.prompt || '' });
  }
  if (pathname === '/api/ai-prompt' && request.method === 'PUT') {
    validateOrigin(request);
    const body = await readJson(request);
    if (typeof body?.prompt !== 'string' || body.prompt.length > 10000) {
      throw new HttpError(400, 'Prompt wajib berupa teks maksimal 10.000 karakter.');
    }
    const prompt = body.prompt.trim();
    await env.DB.prepare(
      `INSERT INTO user_ai_prompts (user_id, prompt, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id) DO UPDATE SET prompt = excluded.prompt, updated_at = CURRENT_TIMESTAMP`,
    ).bind(session.id, prompt).run();
    return json({ ok: true, prompt });
  }
  if (pathname === '/api/jobs' && request.method === 'PUT') {
    validateOrigin(request);
    const body = await readJson(request);
    const submittedJobs = validateJobs(body?.jobs);
    const stored = await env.DB.prepare(
      'SELECT jobs_json FROM user_jobs WHERE user_id = ?',
    ).bind(session.id).first();
    let previousJobs = [];
    if (stored) {
      try {
        previousJobs = validateJobs(JSON.parse(stored.jobs_json));
      } catch (error) {
        console.error('Data tracker akun di D1 tidak valid:', error);
        throw new HttpError(500, 'Data tracker tersimpan tetapi tidak dapat diperbarui.');
      }
    }
    const previousById = new Map(previousJobs.map((job) => [job.id, job]));
    const deduplicatedSubmitted = [];
    const submittedIndexByIdentity = new Map();
    for (const job of submittedJobs) {
      const identity = jobIdentity(job);
      if (submittedIndexByIdentity.has(identity)) {
        const existingIdx = submittedIndexByIdentity.get(identity);
        const existingJob = deduplicatedSubmitted[existingIdx];
        const targetId = previousById.has(existingJob.id)
          ? existingJob.id
          : (previousById.has(job.id) ? job.id : existingJob.id);
        deduplicatedSubmitted[existingIdx] = {
          ...existingJob,
          ...job,
          id: targetId,
          createdAt: existingJob.createdAt || job.createdAt,
          createdBy: existingJob.createdBy || job.createdBy,
        };
      } else {
        submittedIndexByIdentity.set(identity, deduplicatedSubmitted.length);
        deduplicatedSubmitted.push(job);
      }
    }
    const finalSubmittedJobs = deduplicatedSubmitted;
    for (const job of finalSubmittedJobs) {
      const previous = previousById.get(job.id);
      if (!previous || jobIdentity(previous) !== jobIdentity(job)) {
        assertNoDuplicateJob(job, finalSubmittedJobs, job.id);
      }
    }
    const jobs = finalSubmittedJobs.map((job) => {
      const previous = previousById.get(job.id);
      return {
        ...job,
        createdBy: previous ? previous.createdBy : session.username,
      };
    });
    await env.DB.prepare(
      `INSERT INTO user_jobs (user_id, jobs_json, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id) DO UPDATE SET jobs_json = excluded.jobs_json, updated_at = CURRENT_TIMESTAMP`,
    ).bind(session.id, JSON.stringify(jobs)).run();
    return json({ ok: true, count: jobs.length });
  }
  if (pathname === '/api/export/xlsx' && request.method === 'POST') {
    validateOrigin(request);
    return exportXlsx(request);
  }
  if (pathname === '/api/import/parse' && request.method === 'POST') {
    validateOrigin(request);
    const contentType = request.headers.get('Content-Type') || '';
    let result;
    if (contentType.includes('application/json')) {
      const body = await readJson(request, MAX_IMPORT_JSON_BYTES);
      if (typeof body?.csv === 'string') {
        const matrix = parseCsv(body.csv);
        result = parseMatrixToJobs(matrix);
      } else if (Array.isArray(body?.rows)) {
        result = parseMatrixToJobs(body.rows);
      } else {
        throw new HttpError(400, 'Data JSON tidak valid untuk parsing lowongan.');
      }
    } else {
      const declaredLength = Number(request.headers.get('Content-Length') || 0);
      if (declaredLength > MAX_BODY_BYTES) {
        throw new HttpError(413, 'Ukuran file melebihi batas maksimal 2MB.');
      }
      const arrayBuffer = await request.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_BODY_BYTES) {
        throw new HttpError(413, 'Ukuran file melebihi batas maksimal 2MB.');
      }
      const buffer = Buffer.from(arrayBuffer);
      const fileName = decodeURIComponent(request.headers.get('X-File-Name') || '');
      if (fileName.toLowerCase().endsWith('.xls')) {
        throw new HttpError(415, 'Format .xls lama belum didukung. Simpan file sebagai .xlsx atau .csv.');
      }
      result = await parseExcelOrCsvBuffer(buffer, fileName);
    }
    return json({ ok: true, ...result });
  }

  throw new HttpError(404, 'Endpoint tidak ditemukan.');
}

export default {
  async fetch(request, env) {
    try {
      const response = await route(request, env);
      const headers = new Headers(response.headers);
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('X-Frame-Options', 'DENY');
      headers.set('Referrer-Policy', 'same-origin');
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error('Cloudflare Worker request failed:', error);
      return json({ error: 'Terjadi kesalahan saat memproses permintaan.' }, 500);
    }
  },
};

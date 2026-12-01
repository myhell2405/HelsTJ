# HelsTJ Job Tracker

HelsTJ adalah aplikasi job tracker multi-akun. Halaman utama menampilkan login dan pendaftaran; setiap akun memiliki dashboard, daftar lowongan, tugas, dan catatan harian yang terpisah.

## Fitur

- Pendaftaran dengan username, email, dan kata sandi; login dengan username atau email.
- Dashboard pribadi untuk mencatat, mengedit, menghapus, mengimpor, serta mengekspor lowongan.
- Tabel lowongan menampilkan nomor, posisi, perusahaan, status, dan URL; aksi hapus, edit, serta lihat membuka detail lengkap.
- Status lowongan terdiri dari Pantauan, Sudah dilamar, Diproses, dan Ditolak. Ringkasan “Sudah dilamar” juga menghitung lowongan yang sedang diproses atau ditolak.
- Daftar tugas menampilkan 10 tugas per halaman, mengurutkan tugas belum selesai di atas, dan hanya mengizinkan subtugas pada tugas utama yang belum selesai.
- Diary dapat difilter per bulan dan rentang tanggal inklusif, dibaca dalam popup, serta diekspor ke DOCX.
- Ikon profil dan nama akun di pojok kanan atas untuk mengatur username, email pemulihan, atau kata sandi.
- Perubahan profil baru diterapkan setelah kode verifikasi dikirim ke email terdaftar; perubahan email juga memerlukan kode di alamat email baru.
- Reset kata sandi melalui tautan email yang berlaku satu jam.
- Tugas dan catatan harian hanya dapat dilihat oleh pemilik akun.

## Teknologi

- Next.js 16, React 19, dan TypeScript untuk antarmuka statis.
- Cloudflare Workers untuk API dan autentikasi.
- Cloudflare D1 untuk akun, sesi, serta data dashboard per akun.
- Resend untuk mengirim email reset kata sandi dan kode verifikasi perubahan akun.

## Pengembangan lokal

Persyaratan: Node.js 22 atau lebih baru dan npm.

1. Pasang dependency:
   ```powershell
   npm install
   ```
2. Buat `.dev.vars` lokal (jangan commit):
   ```text
   RESEND_API_KEY=re_xxxxxxxxx
   EMAIL_FROM=HelsTJ <akun@domain-yang-terverifikasi.example>
   ```
   Verifikasi domain pengirim di Resend sebelum mengirim email.
3. Terapkan migrasi D1 lokal:
   ```powershell
   npx wrangler d1 migrations apply helmy-job-tracker --local
   ```
4. Jalankan aplikasi:
   ```powershell
   npm run dev
   ```

`npm run next:dev` hanya menjalankan antarmuka; API Worker/D1 tidak berjalan pada mode tersebut.

## Deploy ke Cloudflare

1. Login ke Cloudflare dan pastikan konfigurasi D1 pada `wrangler.toml` sesuai.
2. Terapkan migrasi database, termasuk migrasi multi-akun:
   ```powershell
   npm run cf:db:migrate
   ```
   Data tracker bersama yang lama disalin ke akun admin lama pertama agar tetap tersedia sebagai dashboard pribadinya. Migrasi verifikasi akun juga membuat penyimpanan kode perubahan profil.
3. Simpan kredensial Resend sebagai Worker secrets:
   ```powershell
   npx wrangler secret put RESEND_API_KEY
   npx wrangler secret put EMAIL_FROM
   ```
   `EMAIL_FROM` harus berupa alamat dari domain yang sudah diverifikasi di Resend.
4. Build dan deploy:
   ```powershell
   npm run cf:deploy
   ```

Gunakan HTTPS dan jangan publikasikan `.dev.vars`, password, token Cloudflare, atau data tracker.

## Keamanan

- Kata sandi disimpan sebagai hash PBKDF2; sesi menggunakan cookie HttpOnly, Secure, dan SameSite.
- Reset password memakai token acak yang disimpan dalam bentuk hash, kedaluwarsa setelah satu jam, dan membatalkan sesi aktif akun.
- Kode verifikasi perubahan akun disimpan sebagai hash, kedaluwarsa setelah 15 menit, dan dibatasi percobaannya.
- Semua data tracker, tugas, dan catatan dibatasi berdasarkan ID akun di API.
- Email reset tidak mengungkapkan apakah alamat email terdaftar.

## Perintah

- `npm run dev` — build dan jalankan aplikasi lengkap menggunakan Wrangler/D1 lokal.
- `npm run next:dev` — jalankan antarmuka Next.js saja.
- `npm run build` — build dan ekspor situs statis ke `out`.
- `npm test` — jalankan tes aplikasi.
- `npm run cf:db:migrate` — terapkan migrasi D1 remote.
- `npm run cf:deploy` — build dan deploy ke Cloudflare Workers.

"use client";

import { FormEvent, useState } from "react";
import { ArrowLeft, LogIn, UserPlus } from "lucide-react";
import PasswordInput from "./password-input";

type Mode = "login" | "register" | "forgot";

export default function AuthForm() {
  const [mode, setMode] = useState<Mode>("login");
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setSuccess(false);
    const form = new FormData(event.currentTarget);
    const fields = mode === "register"
      ? { username: form.get("username"), email: form.get("email"), password: form.get("password") }
      : mode === "forgot"
        ? { email: form.get("email") }
        : { identifier: form.get("identifier"), password: form.get("password") };
    const endpoint = mode === "register" ? "/api/register" : mode === "forgot" ? "/api/forgot-password" : "/api/login";
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fields),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Permintaan gagal.");
      if (mode === "login") {
        window.location.replace("/");
        return;
      }
      if (mode === "register") {
        setMode("login");
        setSuccess(true);
        setMessage("Akun berhasil dibuat. Silakan masuk.");
      } else {
        setSuccess(true);
        setMessage("Jika email terdaftar, tautan reset akan dikirim ke kotak masuk.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Permintaan tidak dapat diproses.");
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "register" ? "Buat akun HelsTJ." : mode === "forgot" ? "Reset kata sandi." : "Selamat datang.";
  const description = mode === "register"
    ? "Daftar untuk mulai menggunakan dashboard lowongan pribadi."
    : mode === "forgot"
      ? "Masukkan email akun untuk menerima tautan reset."
      : "Masuk untuk membuka dashboard dan tracker lowonganmu.";

  return (
    <section className="login-card">
      <a className="brand auth-brand" href="/" aria-label="HelsTJ">
        <span className="brand-mark">HelsTJ</span>
        <span>hels<em>tj</em></span>
      </a>
      <span className="eyebrow">JOB TRACKER PRIBADI</span>
      <h1>{title}</h1>
      <p>{description}</p>
      <form onSubmit={(event) => void submit(event)}>
        {mode === "register" && <>
          <label className="form-field">Nama pengguna
            <input className="control" name="username" required minLength={3} maxLength={32} pattern="[A-Za-z0-9._\-]+" autoComplete="username" autoFocus />
          </label>
          <label className="form-field" style={{ marginTop: 14 }}>Email
            <input className="control" type="email" name="email" required maxLength={254} autoComplete="email" />
          </label>
        </>}
        {mode === "login" && <label className="form-field">Username atau email
          <input className="control" name="identifier" required maxLength={254} autoComplete="username" autoFocus />
        </label>}
        {mode === "forgot" && <label className="form-field">Email terdaftar
          <input className="control" type="email" name="email" required maxLength={254} autoComplete="email" autoFocus />
        </label>}
        {(mode === "register" || mode === "login") && <label className="form-field" style={{ marginTop: 14 }}>Kata sandi
          <PasswordInput
            name="password"
            required
            minLength={mode === "register" ? 6 : undefined}
            maxLength={256}
            autoComplete={mode === "register" ? "new-password" : "current-password"}
          />
          {mode === "register" && <span className="table-secondary">Minimal 6 karakter.</span>}
        </label>}
        {message && <p className={success ? "auth-success" : "notice"} role="status">{message}</p>}
        <button className="button button-primary full-width" style={{ marginTop: 20 }} disabled={busy}>
          {mode === "register" ? <UserPlus size={15} /> : mode === "forgot" ? <ArrowLeft size={15} /> : <LogIn size={15} />}
          {busy ? "Memproses..." : mode === "register" ? "Daftar" : mode === "forgot" ? "Kirim tautan reset" : "Masuk"}
        </button>
      </form>
      <div className="auth-links">
        {mode === "login" && <>
          <button type="button" className="button button-quiet" onClick={() => { setMode("register"); setMessage(""); }}>Buat akun baru</button>
          <button type="button" className="button button-quiet" onClick={() => { setMode("forgot"); setMessage(""); }}>Lupa kata sandi?</button>
        </>}
        {mode !== "login" && <button type="button" className="button button-quiet" onClick={() => { setMode("login"); setMessage(""); }}>
          Kembali ke login
        </button>}
      </div>
    </section>
  );
}

"use client";

import { FormEvent, useEffect, useState } from "react";
import PasswordInput from "../password-input";

export default function ResetPasswordPage() {
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token") || "");
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password: form.get("password") }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Reset kata sandi gagal.");
      setSuccess(true);
      setMessage("Kata sandi berhasil diubah. Silakan masuk kembali.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Reset kata sandi gagal.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="shell">
      <header className="topbar"><a className="brand" href="/">HelsTJ</a></header>
      <main className="login-wrap">
        <section className="login-card">
          <span className="eyebrow">PEMULIHAN AKUN</span>
          <h1>Buat kata sandi baru.</h1>
          <p>Gunakan kata sandi minimal 6 karakter.</p>
          <form onSubmit={(event) => void submit(event)}>
            <label className="form-field">Kata sandi baru
              <PasswordInput
                name="password"
                required
                minLength={6}
                maxLength={256}
                autoComplete="new-password"
              />
            </label>
            {message && <p className={success ? "auth-success" : "notice"} role="status">{message}</p>}
            <button className="button button-primary full-width" style={{ marginTop: 20 }} disabled={busy || !token || success}>
              {busy ? "Menyimpan..." : "Simpan kata sandi"}
            </button>
          </form>
          <div className="auth-links"><a className="button button-quiet" href="/">Kembali ke login</a></div>
        </section>
      </main>
    </div>
  );
}

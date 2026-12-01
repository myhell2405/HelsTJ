"use client";

import { useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

export default function PasswordInput({ className, ...inputProps }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <span className="password-input-wrap">
      <input
        {...inputProps}
        className={`control${className ? ` ${className}` : ""}`}
        type={visible ? "text" : "password"}
        onInvalid={(event) => {
          if (event.currentTarget.validity.tooShort) {
            event.currentTarget.setCustomValidity(`Kata sandi terlalu pendek. Minimal ${event.currentTarget.minLength} karakter.`);
          }
        }}
        onInput={(event) => event.currentTarget.setCustomValidity("")}
      />
      <button
        className="password-toggle"
        type="button"
        aria-label={visible ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
        aria-pressed={visible}
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </span>
  );
}

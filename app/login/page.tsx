import LoginForm from "./login-form";

export default function LoginPage() {
  return (
    <div className="shell login-page-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="HelsTJ">
          <span className="brand-mark">HelsTJ</span>
          <span>hels<em>tj</em></span>
        </a>
      </header>
      <main className="login-wrap login-page-wrap">
        <LoginForm />
      </main>
    </div>
  );
}

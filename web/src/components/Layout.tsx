import type { ReactNode } from 'react';

export function Logo() {
  return (
    <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true" className="logo">
      <circle cx="16" cy="16" r="14" className="logo-bg" />
      <path d="M6 16c3-5 6.5-7 10-7s7 2 10 7c-3 5-6.5 7-10 7s-7-2-10-7z" className="logo-eye" />
      <circle cx="16" cy="16" r="3.5" className="logo-bg" />
    </svg>
  );
}

export function Header({ admin = false, actions }: { admin?: boolean; actions?: ReactNode }) {
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <a href="/" className="brand">
          <Logo />
          <span>Vigía</span>
          <span className="brand-sub">{admin ? 'Administración' : 'Estado de los servicios'}</span>
        </a>
        <nav className="site-nav">
          {admin ? <a href="/">Ver página pública</a> : <a href="/admin">Administración</a>}
          {actions}
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="site-footer">
      <p>
        <strong>Vigía</strong> revisa cada servicio cada minuto y, cuando algo falla, un modelo de IA en Amazon Bedrock analiza la
        evidencia y propone la causa probable.
      </p>
      <p className="muted">
        Serverless en AWS: Lambda · EventBridge Scheduler · DynamoDB · Bedrock · SNS · API Gateway · Cognito · S3 · CloudFront
      </p>
    </footer>
  );
}

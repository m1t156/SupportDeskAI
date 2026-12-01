'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { MeDto } from '@supportdesk/contracts';
import { ErrorBanner } from '../../components/ErrorBanner';
import { apiRequest, setCsrfToken } from '../../lib/api-client';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [requestId, setRequestId] = useState<string | undefined>(undefined);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setRequestId(undefined);
    setSubmitting(true);

    const res = await apiRequest<MeDto & { csrfToken: string }>('/auth/login', {
      method: 'POST',
      body: { email, password },
    });

    setSubmitting(false);

    if (!res.ok) {
      setRequestId(res.requestId);
      if (res.status === 429) {
        setErrorMsg('Bạn đã đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ít phút.');
      } else if (res.status === 401) {
        setErrorMsg('Email hoặc mật khẩu không đúng.');
      } else {
        setErrorMsg(res.error.message || 'Đăng nhập thất bại.');
      }
      return;
    }

    setCsrfToken(res.data.csrfToken);
    router.replace('/tickets');
  }

  return (
    <main className="container" style={{ maxWidth: '460px', marginTop: '3rem' }}>
      <div className="card">
        <h1 style={{ marginTop: 0 }}>Đăng nhập SupportDesk AI</h1>
        <p style={{ color: 'var(--muted)', fontSize: '0.92rem' }}>
          Dùng tài khoản demo đã seed (dữ liệu hoàn toàn giả lập).
        </p>

        {errorMsg ? <ErrorBanner message={errorMsg} requestId={requestId} /> : null}

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="field">
            <label htmlFor="login-email">Email</label>
            <input
              id="login-email"
              name="email"
              type="email"
              className="input"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="login-password">Mật khẩu</label>
            <input
              id="login-password"
              name="password"
              type="password"
              className="input"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={submitting}
          >
            {submitting ? 'Đang đăng nhập...' : 'Đăng nhập'}
          </button>
        </form>

        <div style={{ marginTop: '1rem', borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
          <div style={{ fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.4rem' }}>
            Chọn nhanh email tài khoản seed (mật khẩu xem trong file .env):
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
            {[
              { label: 'ADMIN_A (WS-A)', email: 'admin_a@supportdesk.invalid' },
              { label: 'AGENT_A (WS-A)', email: 'agent_a@supportdesk.invalid' },
              { label: 'AGENT_A2 (WS-A)', email: 'agent_a2@supportdesk.invalid' },
              { label: 'AGENT_B (WS-B)', email: 'agent_b@supportdesk.invalid' },
            ].map((acc) => (
              <button
                key={acc.email}
                type="button"
                className="btn"
                style={{ fontSize: '0.8rem', padding: '0.3rem 0.55rem' }}
                onClick={() => setEmail(acc.email)}
              >
                {acc.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}


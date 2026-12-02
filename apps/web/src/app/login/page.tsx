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
    <main className="login-shell">
      <section aria-label="Giới thiệu hệ thống" style={{ minWidth: 0 }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.55rem', marginBottom: '0.9rem' }}>
          <span className="brand-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M4 6h16v10H7l-3 3V6z" strokeLinejoin="round" />
            </svg>
          </span>
          <span style={{ fontWeight: 700, fontSize: '1.05rem', color: 'var(--navy)' }}>
            SupportDesk AI
          </span>
          <span className="badge badge-primary">Enterprise Desk</span>
        </div>

        <h1 style={{ margin: '0 0 0.65rem', fontSize: '1.85rem', lineHeight: 1.25, color: 'var(--navy)', letterSpacing: '-0.025em' }}>
          Điều phối hỗ trợ khách hàng chuẩn kiểm soát doanh nghiệp
        </h1>
        <p style={{ margin: '0 0 1.25rem', color: 'var(--muted)', fontSize: '0.95rem', maxWidth: '48ch' }}>
          Không gian làm việc cô lập theo từng workspace, kiểm tra mốc chính sách tự động và gợi ý
          bản nháp AI có trích dẫn nguồn trước khi nhân viên duyệt gửi.
        </p>

        <div className="card-subtle" style={{ display: 'grid', gap: '0.65rem' }}>
          <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            <strong>Cô lập đa tenant &amp; RBAC:</strong> Cookie session bảo mật kèm CSRF token; tách
            biệt dữ liệu giữa <code>WS-A</code> và <code>WS-B</code>.
          </div>
          <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            <strong>Rule Engine &amp; Grounded RAG:</strong> Xác minh hạn 48h/7 ngày không qua LLM;
            trích dẫn chính xác từng chunk tài liệu đã Publish.
          </div>
          <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            <strong>Human-in-the-loop:</strong> Khóa duyệt theo SHA-256 revision và gửi mô phỏng
            idempotent vào DB (không gửi email ra ngoài).
          </div>
        </div>
      </section>

      <div className="card" style={{ boxShadow: 'var(--shadow-md)', padding: '1.5rem' }}>
        <h2 style={{ margin: '0 0 0.3rem', fontSize: '1.25rem', color: 'var(--navy)' }}>
          Đăng nhập SupportDesk AI
        </h2>
        <p style={{ color: 'var(--muted)', fontSize: '0.875rem', margin: '0 0 1rem' }}>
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
              placeholder="agent_a@supportdesk.invalid"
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

        <div style={{ marginTop: '1.1rem', borderTop: '1px solid var(--border)', paddingTop: '0.9rem' }}>
          <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--muted)', marginBottom: '0.5rem' }}>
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
                className="btn btn-sm"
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


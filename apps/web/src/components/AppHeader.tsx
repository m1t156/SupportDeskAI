'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MeDto } from '@supportdesk/contracts';
import { apiRequest, setCsrfToken } from '../lib/api-client';

export function AppHeader({ me }: { me: MeDto }) {
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    await apiRequest('/auth/logout', { method: 'POST' });
    setCsrfToken(null);
    router.replace('/login');
  }

  return (
    <header className="header-bar">
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <Link href="/tickets" style={{ fontWeight: 700, textDecoration: 'none', color: 'inherit' }}>
          SupportDesk AI
        </Link>
        <span className="badge">{me.workspace.code}</span>
        <Link href="/tickets" style={{ fontSize: '0.9rem' }}>
          Hộp thư
        </Link>
        <Link href="/knowledge" style={{ fontSize: '0.9rem' }}>
          Kho chính sách
        </Link>
        <Link href="/audit" style={{ fontSize: '0.9rem' }}>
          Audit
        </Link>
        {me.role === 'ADMIN' ? (
          <Link href="/metrics" style={{ fontSize: '0.9rem' }}>
            Metrics
          </Link>
        ) : null}
        <span style={{ fontSize: '0.9rem', color: 'var(--muted)' }}>
          {me.user.displayName} ({me.role})
        </span>
      </div>
      <button
        type="button"
        className="btn"
        onClick={() => void handleLogout()}
        disabled={loggingOut}
      >
        {loggingOut ? 'Đang đăng xuất...' : 'Đăng xuất'}
      </button>
    </header>
  );
}


'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MeDto } from '@supportdesk/contracts';
import { apiRequest, setCsrfToken } from '../lib/api-client';

export function AppHeader({ me }: { me: MeDto }) {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    await apiRequest('/auth/logout', { method: 'POST' });
    setCsrfToken(null);
    router.replace('/login');
  }

  const navItems = [
    {
      href: '/tickets',
      label: 'Hộp thư',
      active: pathname === '/tickets' || pathname.startsWith('/tickets/'),
    },
    {
      href: '/knowledge',
      label: 'Kho chính sách',
      active: pathname.startsWith('/knowledge'),
    },
    {
      href: '/audit',
      label: 'Audit',
      active: pathname.startsWith('/audit'),
    },
    ...(me.role === 'ADMIN'
      ? [
        {
          href: '/metrics',
          label: 'Metrics',
          active: pathname.startsWith('/metrics'),
        },
      ]
      : []),
  ];

  return (
    <header className="header-bar">
            <div className="header-inner">
              <div className="header-left">
                <Link href="/tickets" className="brand-link">
                  <span className="brand-icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <path d="M4 6h16v10H7l-3 3V6z" strokeLinejoin="round" />
                    </svg>
                  </span>
                  <span>SupportDesk AI</span>
                </Link>
                <span className="badge badge-primary">{me.workspace.code}</span>
                <nav className="nav-links" aria-label="Điều hướng chính">
                  {navItems.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={item.active ? 'page' : undefined}
                      className={item.active ? 'nav-link nav-link-active' : 'nav-link'}
                    >
                      {item.label}
                    </Link>
                  ))}
                </nav>
              </div>

              <div className="header-right">
                <span className="user-chip">
                  <strong>{me.user.displayName}</strong>
                  <span style={{ color: 'var(--muted-soft)' }}>({me.role})</span>
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleLogout()}
                  disabled={loggingOut}
                >
                  {loggingOut ? 'Đang đăng xuất...' : 'Đăng xuất'}
                </button>
              </div>
            </div>
          </header>
        );
}

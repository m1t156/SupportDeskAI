'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import type { MeDto } from '@supportdesk/contracts';
import { apiRequest } from '../lib/api-client';

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    let active = true;
    apiRequest<MeDto>('/me').then((res) => {
      if (!active) return;
      router.replace(res.ok ? '/tickets' : '/login');
    });
    return () => {
      active = false;
    };
  }, [router]);

  return (
    <main className="container">
      <div className="card">
        <h1>SupportDesk AI</h1>
        <p>Đang kiểm tra phiên đăng nhập...</p>
      </div>
    </main>
  );
}

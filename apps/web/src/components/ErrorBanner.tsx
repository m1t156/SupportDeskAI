'use client';

import { useState } from 'react';

export function ErrorBanner({
  message,
  requestId,
  variant = 'error',
  onReload,
}: {
  message: string;
  requestId?: string;
  variant?: 'error' | 'warn';
  onReload?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  function copyRequestId() {
    if (!requestId || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    void navigator.clipboard.writeText(requestId).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <div
      role="alert"
      className={variant === 'warn' ? 'alert alert-warn' : 'alert alert-error'}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            style={{ flexShrink: 0 }}
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <span>{message}</span>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          {requestId ? (
            <button type="button" className="btn btn-sm" onClick={copyRequestId}>
              {copied ? 'Đã copy requestId' : `Copy requestId (${requestId.slice(0, 8)})`}
            </button>
          ) : null}
          {onReload ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={onReload}>
              Tải lại dữ liệu
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

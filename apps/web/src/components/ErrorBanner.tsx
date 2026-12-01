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
        <span>{message}</span>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          {requestId ? (
            <button type="button" className="btn" onClick={copyRequestId}>
              {copied ? 'Đã copy requestId' : `Copy requestId (${requestId.slice(0, 8)})`}
            </button>
          ) : null}
          {onReload ? (
            <button type="button" className="btn btn-primary" onClick={onReload}>
              Tải lại dữ liệu
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}


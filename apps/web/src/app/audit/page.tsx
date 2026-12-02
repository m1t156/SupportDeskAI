'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { AuditEventDto, MeDto } from '@supportdesk/contracts';
import { AppHeader } from '../../components/AppHeader';
import { ErrorBanner } from '../../components/ErrorBanner';
import { apiRequest, formatVietnamTime } from '../../lib/api-client';

export default function AuditPage() {
  const router = useRouter();
  const [me, setMe] = useState<MeDto | null>(null);
  const [events, setEvents] = useState<AuditEventDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [entityIdFilter, setEntityIdFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorState, setErrorState] = useState<{ msg: string; reqId?: string } | null>(null);

  const loadEvents = useCallback(
    async (cursor?: string) => {
      if (cursor) setLoadingMore(true);
      else setLoading(true);
      setErrorState(null);

      const params = new URLSearchParams();
      params.set('limit', '20');
      if (entityIdFilter.trim()) params.set('entityId', entityIdFilter.trim());
      if (cursor) params.set('cursor', cursor);

      const res = await apiRequest<AuditEventDto[]>(`/audit-events?${params.toString()}`);
      setLoading(false);
      setLoadingMore(false);

      if (!res.ok) {
        if (res.status === 401) {
          router.replace('/login');
          return;
        }
        setErrorState({ msg: res.error.message, reqId: res.requestId });
        return;
      }

      if (cursor) {
        setEvents((prev) => [...prev, ...res.data]);
      } else {
        setEvents(res.data);
      }
      setNextCursor(res.meta?.nextCursor ?? null);
    },
    [entityIdFilter, router],
  );

  useEffect(() => {
    let active = true;
    async function init() {
      const meRes = await apiRequest<MeDto>('/me');
      if (!active) return;
      if (!meRes.ok) {
        router.replace('/login');
        return;
      }
      setMe(meRes.data);
      await loadEvents();
    }
    void init();
    return () => {
      active = false;
    };
  }, [loadEvents, router]);

  function handleFilter(e: FormEvent) {
    e.preventDefault();
    void loadEvents();
  }

  if (!me) {
    return (
      <main className="container">
        <p>Đang tải phiên làm việc...</p>
      </main>
    );
  }

  return (
    <>
      <AppHeader me={me} />
      <main className="container">
        <div className="page-head">
          <div>
            <h1 className="page-title">Nhật ký Audit ({me.workspace.code})</h1>
            <p className="page-subtitle">
              Theo dõi toàn bộ thao tác thay đổi trạng thái, duyệt nháp, gửi mô phỏng và publish tài liệu.
            </p>
          </div>
        </div>

        <section className="card" style={{ marginBottom: '1rem' }}>
          <form
            onSubmit={handleFilter}
            style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end' }}
          >
            <div className="field" style={{ marginBottom: 0, flex: '1 1 280px' }}>
              <label htmlFor="audit-entity-id">Lọc theo Entity ID (Ticket / Draft)</label>
              <input
                id="audit-entity-id"
                className="input"
                placeholder="UUID của ticket hoặc draft..."
                value={entityIdFilter}
                onChange={(e) => setEntityIdFilter(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary">
              Lọc Audit
            </button>
          </form>
        </section>

        {errorState ? (
          <ErrorBanner
            message={errorState.msg}
            requestId={errorState.reqId}
            onReload={() => void loadEvents()}
          />
        ) : null}

        {loading ? (
          <div className="card">Đang tải audit events...</div>
        ) : events.length === 0 ? (
          <div className="card">Chưa có sự kiện audit nào khớp bộ lọc.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
            {events.map((ev) => (
              <article key={ev.id} className="card">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <strong>{ev.action}</strong> · <code>{ev.entityType}</code>:{' '}
                    <code>{ev.entityId}</code>
                  </div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
                    {formatVietnamTime(ev.createdAt)}
                  </div>
                </div>
                <div style={{ fontSize: '0.84rem', color: 'var(--muted)', marginTop: '0.25rem' }}>
                  Actor: <code>{ev.actorId ?? ev.actorType}</code> · RequestId:{' '}
                  <code>{ev.requestId}</code>
                </div>
                <pre
                  style={{
                    margin: '0.5rem 0 0 0',
                    padding: '0.5rem',
                    background: '#f8fafc',
                    borderRadius: '6px',
                    fontSize: '0.8rem',
                    overflowX: 'auto',
                  }}
                >
                  {JSON.stringify(ev.metadata, null, 2)}
                </pre>
              </article>
            ))}

            {nextCursor ? (
              <div style={{ textAlign: 'center', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  className="btn"
                  disabled={loadingMore}
                  onClick={() => void loadEvents(nextCursor)}
                >
                  {loadingMore ? 'Đang tải thêm...' : 'Tải thêm'}
                </button>
              </div>
            ) : null}
          </div>
        )}
      </main>
    </>
  );
}


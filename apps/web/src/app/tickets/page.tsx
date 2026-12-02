'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  codePointLength,
  type CustomerSummaryDto,
  type Language,
  type MeDto,
  type TicketStatus,
  type TicketSummaryDto,
  type WorkspaceMemberDto,
} from '@supportdesk/contracts';
import { AppHeader } from '../../components/AppHeader';
import { ErrorBanner } from '../../components/ErrorBanner';
import { apiRequest, formatVietnamTime } from '../../lib/api-client';

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function TicketsInboxPage() {
  const router = useRouter();
  const [me, setMe] = useState<MeDto | null>(null);
  const [tickets, setTickets] = useState<TicketSummaryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [customers, setCustomers] = useState<CustomerSummaryDto[]>([]);
  const [members, setMembers] = useState<WorkspaceMemberDto[]>([]);

  const [statusFilter, setStatusFilter] = useState<string>('');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('');
  const [searchText, setSearchText] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorState, setErrorState] = useState<{ msg: string; reqId?: string } | null>(null);

  // Create modal state
  const [showCreate, setShowCreate] = useState(false);
  const openBtnRef = useRef<HTMLButtonElement | null>(null);
  const [customerId, setCustomerId] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [receivedAtLocal, setReceivedAtLocal] = useState('');
  const [language, setLanguage] = useState<Language>('vi');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<{ msg: string; reqId?: string } | null>(null);

  const loadTickets = useCallback(
    async (cursor?: string) => {
      if (cursor) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setErrorState(null);

      const params = new URLSearchParams();
      params.set('limit', '20');
      if (statusFilter) params.set('status', statusFilter);
      if (assigneeFilter) params.set('assigneeId', assigneeFilter);
      if (searchText.trim()) params.set('q', searchText.trim());
      if (cursor) params.set('cursor', cursor);

      const res = await apiRequest<TicketSummaryDto[]>(`/tickets?${params.toString()}`);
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
        setTickets((prev) => [...prev, ...res.data]);
      } else {
        setTickets(res.data);
      }
      setNextCursor(res.meta?.nextCursor ?? null);
    },
    [assigneeFilter, router, searchText, statusFilter],
  );

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      const meRes = await apiRequest<MeDto>('/me');
      if (!active) return;
      if (!meRes.ok) {
        router.replace('/login');
        return;
      }
      setMe(meRes.data);

      const [custRes, memRes] = await Promise.all([
        apiRequest<CustomerSummaryDto[]>('/customers'),
        apiRequest<WorkspaceMemberDto[]>('/members'),
      ]);
      if (!active) return;
      if (custRes.ok) {
        setCustomers(custRes.data);
        if (custRes.data[0]) setCustomerId(custRes.data[0].id);
      }
      if (memRes.ok) {
        setMembers(memRes.data);
      }
      await loadTickets();
    }
    void bootstrap();
    return () => {
      active = false;
    };
  }, [loadTickets, router]);

  useEffect(() => {
    if (!showCreate) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setShowCreate(false);
        openBtnRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showCreate]);

  function openCreateModal() {
    setCreateError(null);
    setSubject('');
    setBody('');
    setReceivedAtLocal(toLocalDateTimeInput(new Date()));
    setShowCreate(true);
  }

  async function handleCreateTicket(e: FormEvent) {
    e.preventDefault();
    setCreateError(null);

    const subjTrimmed = subject.trim();
    const subjLen = codePointLength(subjTrimmed);
    if (subjLen < 5 || subjLen > 150) {
      setCreateError({ msg: 'Tiêu đề phải từ 5 đến 150 ký tự Unicode.' });
      return;
    }

    const bodyTrimmed = body.trim();
    const bodyLen = codePointLength(bodyTrimmed);
    if (bodyLen < 1 || bodyLen > 10000) {
      setCreateError({ msg: 'Nội dung tin nhắn đầu phải từ 1 đến 10.000 ký tự.' });
      return;
    }

    const receivedIso = new Date(receivedAtLocal).toISOString();
    setCreating(true);
    const res = await apiRequest<{ id: string }>('/tickets', {
      method: 'POST',
      body: {
        customerId,
        subject: subjTrimmed,
        body: bodyTrimmed,
        receivedAt: receivedIso,
        language,
      },
    });
    setCreating(false);

    if (!res.ok) {
      setCreateError({ msg: res.error.message, reqId: res.requestId });
      return;
    }

    setShowCreate(false);
    router.push(`/tickets/${res.data.id}`);
  }

  if (!me) {
    return (
      <main className="container">
        <p>Đang tải phiên làm việc...</p>
      </main>
    );
  }

  const hasFilters = Boolean(statusFilter || assigneeFilter || searchText.trim());

  return (
    <>
      <AppHeader me={me} />
      <main className="container">
        <div className="page-head">
          <div>
            <h1 className="page-title">Hộp thư Ticket ({me.workspace.name})</h1>
            <p className="page-subtitle">
              Quản lý yêu cầu hỗ trợ, liên kết đơn hàng và duyệt phản hồi theo từng workspace.
            </p>
          </div>
          <button
            ref={openBtnRef}
            type="button"
            className="btn btn-primary"
            onClick={openCreateModal}
          >
            Tạo ticket mới
          </button>
        </div>

        <section className="card" style={{ marginBottom: '1rem' }} aria-label="Bộ lọc ticket">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadTickets();
            }}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: '0.75rem',
              alignItems: 'end',
            }}
          >
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="filter-q">Tìm kiếm</label>
              <input
                id="filter-q"
                className="input"
                placeholder="Tiêu đề hoặc mã ticket..."
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="filter-status">Trạng thái</label>
              <select
                id="filter-status"
                className="select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as TicketStatus | '')}
              >
                <option value="">Tất cả trạng thái</option>
                <option value="OPEN">OPEN</option>
                <option value="IN_PROGRESS">IN_PROGRESS</option>
                <option value="WAITING_CUSTOMER">WAITING_CUSTOMER</option>
                <option value="RESOLVED">RESOLVED</option>
                <option value="CLOSED">CLOSED</option>
              </select>
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="filter-assignee">Người xử lý</label>
              <select
                id="filter-assignee"
                className="select"
                value={assigneeFilter}
                onChange={(e) => setAssigneeFilter(e.target.value)}
              >
                <option value="">Tất cả nhân viên</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.displayName} ({m.role})
                  </option>
                ))}
              </select>
            </div>

            <button type="submit" className="btn btn-primary">
              Lọc
            </button>
          </form>
        </section>

        {errorState ? (
          <ErrorBanner
            message={errorState.msg}
            requestId={errorState.reqId}
            onReload={() => void loadTickets()}
          />
        ) : null}

        {loading ? (
          <div className="card">Đang tải danh sách ticket...</div>
        ) : tickets.length === 0 ? (
          <div className="card">
            {hasFilters
              ? 'Không tìm thấy ticket nào phù hợp với bộ lọc hiện tại.'
              : 'Workspace chưa có ticket nào. Hãy tạo ticket mới để bắt đầu.'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {tickets.map((t) => (
              <article key={t.id} className="ticket-row">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '0.75rem',
                    flexWrap: 'wrap',
                    alignItems: 'flex-start',
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 320px' }}>
                    <Link
                      href={`/tickets/${t.id}`}
                      style={{ fontSize: '1.02rem', fontWeight: 650, color: 'var(--navy)' }}
                    >
                      {t.code ? `[${t.code}] ` : ''}
                      {t.subject}
                    </Link>
                    <div style={{ fontSize: '0.84rem', color: 'var(--muted)', marginTop: '0.3rem' }}>
                      Khách: <strong>{t.customer.displayName}</strong>
                      {t.orderCode ? ` · Đơn: ${t.orderCode}` : ''}
                      {t.assignee ? ` · Phụ trách: ${t.assignee.displayName}` : ' · Chưa gán'}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <span className={`badge badge-${t.status.toLowerCase()}`}>{t.status}</span>
                    <div className="mono" style={{ fontSize: '0.78rem', color: 'var(--muted-soft)', marginTop: '0.35rem' }}>
                      v{t.version} · Báo lúc: {formatVietnamTime(t.firstIssueReportedAt)}
                    </div>
                  </div>
                </div>
              </article>
            ))}

            {nextCursor ? (
              <div style={{ textAlign: 'center', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  className="btn"
                  disabled={loadingMore}
                  onClick={() => void loadTickets(nextCursor)}
                >
                  {loadingMore ? 'Đang tải thêm...' : 'Tải thêm'}
                </button>
              </div>
            ) : null}
          </div>
        )}
      </main>

      {showCreate ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="create-title">
          <div className="modal-panel">
            <h2 id="create-title" style={{ marginTop: 0 }}>
              Tạo ticket mới
            </h2>

            {createError ? (
              <ErrorBanner message={createError.msg} requestId={createError.reqId} />
            ) : null}

            <form onSubmit={(e) => void handleCreateTicket(e)}>
              <div className="field">
                <label htmlFor="create-customer">Khách hàng</label>
                <select
                  id="create-customer"
                  className="select"
                  required
                  disabled={customers.length === 0}
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                >
                  {customers.length === 0 ? (
                    <option value="">Đang tải danh sách khách hàng...</option>
                  ) : (
                    customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code ? `${c.code} — ` : ''}
                        {c.displayName}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="field">
                <label htmlFor="create-subject">
                  Tiêu đề ({codePointLength(subject.trim())}/150)
                </label>
                <input
                  id="create-subject"
                  className="input"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="create-body">Nội dung tin nhắn đầu của khách</label>
                <textarea
                  id="create-body"
                  className="textarea"
                  rows={4}
                  required
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="create-received-at">Thời điểm khách báo vấn đề</label>
                <input
                  id="create-received-at"
                  type="datetime-local"
                  className="input"
                  required
                  value={receivedAtLocal}
                  onChange={(e) => setReceivedAtLocal(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="create-lang">Ngôn ngữ phản hồi</label>
                <select
                  id="create-lang"
                  className="select"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as Language)}
                >
                  <option value="vi">Tiếng Việt (vi)</option>
                  <option value="en">English (en)</option>
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setShowCreate(false);
                    openBtnRef.current?.focus();
                  }}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={creating || customers.length === 0 || !customerId}
                >
                  {creating ? 'Đang tạo...' : 'Tạo ticket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}


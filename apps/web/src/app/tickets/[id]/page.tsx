'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type {
  MeDto,
  OrderDetailDto,
  TicketDetailDto,
  WorkspaceMemberDto,
} from '@supportdesk/contracts';
import { AppHeader } from '../../../components/AppHeader';
import { ErrorBanner } from '../../../components/ErrorBanner';
import {
  apiRequest,
  formatMinorMoney,
  formatVietnamTime,
} from '../../../lib/api-client';

export default function TicketDetailPage() {
  const params = useParams<{ id: string }>();
  const ticketId = params.id;
  const router = useRouter();

  const [me, setMe] = useState<MeDto | null>(null);
  const [ticket, setTicket] = useState<TicketDetailDto | null>(null);
  const [customerOrders, setCustomerOrders] = useState<OrderDetailDto[]>([]);
  const [members, setMembers] = useState<WorkspaceMemberDto[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorState, setErrorState] = useState<{
    msg: string;
    reqId?: string;
    isConflict?: boolean;
  } | null>(null);

  // Forms
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [editSubject, setEditSubject] = useState('');
  const [selectedAssigneeId, setSelectedAssigneeId] = useState('');
  const [msgType, setMsgType] = useState<'INBOUND' | 'INTERNAL_NOTE'>('INTERNAL_NOTE');
  const [msgBody, setMsgBody] = useState('');
  const [resolveReason, setResolveReason] = useState('');
  const [closeReason, setCloseReason] = useState('');

  const fetchTicketSnapshot = useCallback(async () => {
    const meRes = await apiRequest<MeDto>('/me');
    if (!meRes.ok) {
      return { redirectLogin: true as const };
    }
    const ticketRes = await apiRequest<TicketDetailDto>(`/tickets/${ticketId}`);
    if (!ticketRes.ok) {
      return {
        redirectLogin: false as const,
        me: meRes.data,
        error: {
          msg:
            ticketRes.status === 404
              ? 'Không tìm thấy ticket trong workspace hiện tại.'
              : ticketRes.error.message,
          reqId: ticketRes.requestId,
        },
      };
    }

    const t = ticketRes.data;
    const [ordersRes, membersRes] = await Promise.all([
      apiRequest<OrderDetailDto[]>(`/orders?customerId=${t.customer.id}`),
      apiRequest<WorkspaceMemberDto[]>('/members'),
    ]);

    return {
      redirectLogin: false as const,
      me: meRes.data,
      ticket: t,
      orders: ordersRes.ok ? ordersRes.data : [],
      members: membersRes.ok ? membersRes.data : [],
    };
  }, [ticketId]);

  const applySnapshot = useCallback(
    (snap: Awaited<ReturnType<typeof fetchTicketSnapshot>>) => {
      if (snap.redirectLogin) {
        router.replace('/login');
        return;
      }
      setMe(snap.me);
      if ('error' in snap && snap.error) {
        setErrorState(snap.error);
        setLoading(false);
        return;
      }
      if ('ticket' in snap && snap.ticket) {
        setTicket(snap.ticket);
        setEditSubject(snap.ticket.subject);
        setSelectedAssigneeId(snap.ticket.assignee?.id ?? '');
        setSelectedOrderId(snap.ticket.orderId ?? snap.orders[0]?.id ?? '');
        setCustomerOrders(snap.orders);
        setMembers(snap.members);
      }
      setLoading(false);
    },
    [router],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorState(null);
    const snap = await fetchTicketSnapshot();
    applySnapshot(snap);
  }, [applySnapshot, fetchTicketSnapshot]);

  useEffect(() => {
    let active = true;
    async function init() {
      const snap = await fetchTicketSnapshot();
      if (!active) return;
      applySnapshot(snap);
    }
    void init();
    return () => {
      active = false;
    };
  }, [applySnapshot, fetchTicketSnapshot]);

  function handleActionFailure(res: {
    status: number;
    error: { code: string; message: string };
    requestId: string;
  }) {
    const isConflict = res.status === 409 && res.error.code === 'VERSION_CONFLICT';
    setErrorState({
      msg: isConflict
        ? 'Dữ liệu ticket đã thay đổi ở tab/người dùng khác (409 VERSION_CONFLICT). Vui lòng tải lại trước khi thao tác tiếp.'
        : res.error.message,
      reqId: res.requestId,
      isConflict,
    });
  }

  async function handleClaim() {
    if (!ticket) return;
    setBusy(true);
    setErrorState(null);
    const res = await apiRequest<TicketDetailDto>(`/tickets/${ticket.id}/claim`, {
      method: 'POST',
      body: { expectedVersion: ticket.version },
    });
    setBusy(false);
    if (!res.ok) {
      handleActionFailure(res);
      return;
    }
    setTicket(res.data);
  }

  async function handleLinkOrder(e: FormEvent) {
    e.preventDefault();
    if (!ticket || !selectedOrderId) return;
    setBusy(true);
    setErrorState(null);
    const res = await apiRequest<TicketDetailDto>(`/tickets/${ticket.id}/order`, {
      method: 'PATCH',
      body: { expectedVersion: ticket.version, orderId: selectedOrderId },
    });
    setBusy(false);
    if (!res.ok) {
      handleActionFailure(res);
      return;
    }
    setTicket(res.data);
  }

  async function handleUpdateTicket(e: FormEvent) {
    e.preventDefault();
    if (!ticket || !me) return;
    setBusy(true);
    setErrorState(null);
    const payload: Record<string, unknown> = {
      expectedVersion: ticket.version,
      subject: editSubject.trim(),
    };
    if (me.role === 'ADMIN') {
      payload.assigneeId = selectedAssigneeId ? selectedAssigneeId : null;
    }
    const res = await apiRequest<TicketDetailDto>(`/tickets/${ticket.id}`, {
      method: 'PATCH',
      body: payload,
    });
    setBusy(false);
    if (!res.ok) {
      handleActionFailure(res);
      return;
    }
    setTicket(res.data);
  }

  async function handleAddMessage(e: FormEvent) {
    e.preventDefault();
    if (!ticket) return;
    setBusy(true);
    setErrorState(null);
    const res = await apiRequest<TicketDetailDto>(`/tickets/${ticket.id}/messages`, {
      method: 'POST',
      body: {
        expectedVersion: ticket.version,
        type: msgType,
        body: msgBody,
        ...(msgType === 'INBOUND' ? { receivedAt: new Date().toISOString() } : {}),
      },
    });
    setBusy(false);
    if (!res.ok) {
      handleActionFailure(res);
      return;
    }
    setMsgBody('');
    setTicket(res.data);
  }

  async function handleResolve(e: FormEvent) {
    e.preventDefault();
    if (!ticket) return;
    setBusy(true);
    setErrorState(null);
    const res = await apiRequest<TicketDetailDto>(`/tickets/${ticket.id}/resolve`, {
      method: 'POST',
      body: { expectedVersion: ticket.version, reason: resolveReason },
    });
    setBusy(false);
    if (!res.ok) {
      handleActionFailure(res);
      return;
    }
    setResolveReason('');
    setTicket(res.data);
  }

  async function handleClose(e: FormEvent) {
    e.preventDefault();
    if (!ticket) return;
    setBusy(true);
    setErrorState(null);
    const res = await apiRequest<TicketDetailDto>(`/tickets/${ticket.id}/close`, {
      method: 'POST',
      body: { expectedVersion: ticket.version, reason: closeReason },
    });
    setBusy(false);
    if (!res.ok) {
      handleActionFailure(res);
      return;
    }
    setCloseReason('');
    setTicket(res.data);
  }

  if (loading && !ticket) {
    return (
      <main className="container">
        <p>Đang tải chi tiết ticket...</p>
      </main>
    );
  }

  if (!me || !ticket) {
    return (
      <main className="container">
        <p>
          <Link href="/tickets">← Quay lại hộp thư</Link>
        </p>
        {errorState ? (
          <ErrorBanner message={errorState.msg} requestId={errorState.reqId} />
        ) : null}
      </main>
    );
  }

  const isClosed = ticket.status === 'CLOSED';

  return (
    <>
      <AppHeader me={me} />
      <main className="container">
        <div style={{ marginBottom: '0.75rem' }}>
          <Link href="/tickets">← Quay lại danh sách ticket</Link>
        </div>

        {errorState ? (
          <ErrorBanner
            message={errorState.msg}
            requestId={errorState.reqId}
            variant={errorState.isConflict ? 'warn' : 'error'}
            onReload={errorState.isConflict ? () => void loadAll() : undefined}
          />
        ) : null}

        {isClosed ? (
          <div className="alert alert-warn" role="status">
            Ticket đã <strong>CLOSED</strong> (chế độ chỉ đọc). Nếu khách có vấn đề mới, hãy tạo
            ticket mới.
          </div>
        ) : null}

        <div className="card" style={{ marginBottom: '1rem' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.75rem',
            }}
          >
            <div>
              <h1 style={{ margin: 0, fontSize: '1.35rem' }}>
                {ticket.code ? `[${ticket.code}] ` : ''}
                {ticket.subject}
              </h1>
              <div style={{ fontSize: '0.88rem', color: 'var(--muted)', marginTop: '0.25rem' }}>
                ID: <code>{ticket.id}</code> · Version: <strong>v{ticket.version}</strong> · Báo
                vấn đề lúc: <strong>{formatVietnamTime(ticket.firstIssueReportedAt)}</strong>
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <span className={`badge badge-${ticket.status.toLowerCase()}`}>{ticket.status}</span>
              {ticket.status === 'OPEN' && !ticket.assignee ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => void handleClaim()}
                >
                  Nhận xử lý (Claim)
                </button>
              ) : null}
            </div>
          </div>
        </div>

        <div className="grid-detail">
          {/* Left Column: Timeline & Messages */}
          <section className="card" aria-label="Lịch sử trao đổi">
            <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Timeline hội thoại</h2>
            {ticket.messages.map((m) => (
              <div
                key={m.id}
                className={`msg-card msg-${m.type.toLowerCase()}`}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    fontSize: '0.82rem',
                    color: 'var(--muted)',
                    marginBottom: '0.35rem',
                  }}
                >
                  <strong>
                    {m.type === 'INBOUND'
                      ? 'Khách hàng (INBOUND)'
                      : m.type === 'OUTBOUND'
                        ? 'Phản hồi đã gửi — mô phỏng (OUTBOUND)'
                        : `Ghi chú nội bộ (INTERNAL_NOTE)${m.authorName ? ` · ${m.authorName}` : ''}`}
                  </strong>
                  <span>{formatVietnamTime(m.receivedAt)}</span>
                </div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
              </div>
            ))}

            <form onSubmit={(e) => void handleAddMessage(e)} style={{ marginTop: '1rem' }}>
              <h3 style={{ fontSize: '1rem', marginBottom: '0.5rem' }}>Thêm ghi chú / phản hồi</h3>
              <div className="field">
                <label htmlFor="msg-type">Loại thông điệp</label>
                <select
                  id="msg-type"
                  className="select"
                  disabled={isClosed || busy}
                  value={msgType}
                  onChange={(e) => setMsgType(e.target.value as 'INBOUND' | 'INTERNAL_NOTE')}
                >
                  <option value="INTERNAL_NOTE">Ghi chú nội bộ (INTERNAL_NOTE)</option>
                  <option value="INBOUND">Khách phản hồi mô phỏng (INBOUND)</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="msg-body">Nội dung</label>
                <textarea
                  id="msg-body"
                  className="textarea"
                  rows={3}
                  required
                  disabled={isClosed || busy}
                  value={msgBody}
                  onChange={(e) => setMsgBody(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={isClosed || busy}>
                Lưu thông điệp
              </button>
            </form>
          </section>

          {/* Right Column: Customer, Order, Rule Facts & State Actions */}
          <aside style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <section className="card" aria-label="Thông tin khách hàng và đơn hàng">
              <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Khách hàng &amp; Đơn hàng</h2>
              <p style={{ margin: '0.25rem 0' }}>
                <strong>{ticket.customer.displayName}</strong>{' '}
                {ticket.customer.code ? `(${ticket.customer.code})` : ''}
              </p>
              <p style={{ margin: '0.25rem 0', fontSize: '0.88rem', color: 'var(--muted)' }}>
                {ticket.customer.syntheticEmail}
              </p>

              <form onSubmit={(e) => void handleLinkOrder(e)} style={{ marginTop: '0.75rem' }}>
                <div className="field">
                  <label htmlFor="link-order-select">Liên kết đơn hàng cùng khách</label>
                  <select
                    id="link-order-select"
                    className="select"
                    disabled={isClosed || busy || customerOrders.length === 0}
                    value={selectedOrderId}
                    onChange={(e) => setSelectedOrderId(e.target.value)}
                  >
                    {customerOrders.length === 0 ? (
                      <option value="">Không có đơn của khách này</option>
                    ) : (
                      customerOrders.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.code ?? o.id.slice(0, 8)} — {o.status}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <button
                  type="submit"
                  className="btn"
                  disabled={isClosed || busy || !selectedOrderId}
                >
                  Liên kết đơn hàng
                </button>
              </form>

              {ticket.order ? (
                <div style={{ marginTop: '1rem', borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
                  <div style={{ fontSize: '0.9rem', marginBottom: '0.4rem' }}>
                    Đơn <strong>{ticket.order.code ?? ticket.order.id}</strong> · Trạng thái:{' '}
                    <strong>{ticket.order.status}</strong>
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--muted)', marginBottom: '0.5rem' }}>
                    Giao lúc: {formatVietnamTime(ticket.order.deliveredAt)}
                  </div>
                  <ul style={{ paddingLeft: '1.1rem', margin: '0 0 0.5rem 0', fontSize: '0.9rem' }}>
                    {ticket.order.items.map((item) => (
                      <li key={item.id}>
                        <code>{item.sku}</code> — {item.name} × {item.quantity} (
                        {formatMinorMoney(item.subtotalMinor, ticket.order!.currency)})
                      </li>
                    ))}
                  </ul>
                  <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                    Tổng đơn: {formatMinorMoney(ticket.order.totalMinor, ticket.order.currency)}
                  </div>
                </div>
              ) : null}

              <div style={{ marginTop: '1rem', borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
                <h3 style={{ margin: '0 0 0.4rem 0', fontSize: '0.95rem' }}>
                  Kiểm tra mốc chính sách (Rule Engine — không dùng LLM)
                </h3>
                <div style={{ fontSize: '0.88rem' }}>
                  <div>
                    Thiếu/hỏng hàng (48h):{' '}
                    <strong>{ticket.ruleEvaluation.missingOrDamaged48h}</strong>
                  </div>
                  <div>
                    Đổi ý (7 ngày): <strong>{ticket.ruleEvaluation.changeOfMind7d}</strong>
                  </div>
                  {ticket.ruleEvaluation.elapsedHours !== null ? (
                    <div>Chênh lệch thời gian: {ticket.ruleEvaluation.elapsedHours} giờ</div>
                  ) : null}
                  {ticket.ruleEvaluation.contradiction ? (
                    <div style={{ color: 'var(--danger)' }}>
                      Mâu thuẫn: {ticket.ruleEvaluation.contradiction}
                    </div>
                  ) : null}
                  {ticket.ruleEvaluation.missingFacts.length > 0 ? (
                    <div style={{ color: 'var(--muted)' }}>
                      Thiếu dữ kiện: {ticket.ruleEvaluation.missingFacts.join(', ')}
                    </div>
                  ) : null}
                </div>
              </div>
            </section>

            <section className="card" aria-label="Cập nhật và trạng thái ticket">
              <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Cập nhật &amp; Trạng thái</h2>

              <form onSubmit={(e) => void handleUpdateTicket(e)} style={{ marginBottom: '1rem' }}>
                <div className="field">
                  <label htmlFor="edit-subject">Tiêu đề ticket</label>
                  <input
                    id="edit-subject"
                    className="input"
                    disabled={isClosed || busy}
                    value={editSubject}
                    onChange={(e) => setEditSubject(e.target.value)}
                  />
                </div>
                {me.role === 'ADMIN' ? (
                  <div className="field">
                    <label htmlFor="edit-assignee">Phân công xử lý (ADMIN)</label>
                    <select
                      id="edit-assignee"
                      className="select"
                      disabled={isClosed || busy}
                      value={selectedAssigneeId}
                      onChange={(e) => setSelectedAssigneeId(e.target.value)}
                    >
                      <option value="">Chưa gán</option>
                      {members.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.displayName} ({m.role})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                <button type="submit" className="btn" disabled={isClosed || busy}>
                  Lưu thay đổi
                </button>
              </form>

              {ticket.status === 'IN_PROGRESS' || ticket.status === 'WAITING_CUSTOMER' ? (
                <form
                  onSubmit={(e) => void handleResolve(e)}
                  style={{ borderTop: '1px solid var(--border)', paddingTop: '0.75rem', marginBottom: '0.75rem' }}
                >
                  <div className="field">
                    <label htmlFor="resolve-reason">Lý do hoàn tất (Resolve)</label>
                    <input
                      id="resolve-reason"
                      className="input"
                      required
                      disabled={busy}
                      value={resolveReason}
                      onChange={(e) => setResolveReason(e.target.value)}
                    />
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    Đánh dấu RESOLVED
                  </button>
                </form>
              ) : null}

              {me.role === 'ADMIN' && ticket.status === 'RESOLVED' ? (
                <form
                  onSubmit={(e) => void handleClose(e)}
                  style={{ borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}
                >
                  <div className="field">
                    <label htmlFor="close-reason">Lý do đóng ticket (ADMIN Close)</label>
                    <input
                      id="close-reason"
                      className="input"
                      required
                      disabled={busy}
                      value={closeReason}
                      onChange={(e) => setCloseReason(e.target.value)}
                    />
                  </div>
                  <button type="submit" className="btn btn-danger" disabled={busy}>
                    Đóng ticket (CLOSED)
                  </button>
                </form>
              ) : null}
            </section>
          </aside>
        </div>
      </main>
    </>
  );
}

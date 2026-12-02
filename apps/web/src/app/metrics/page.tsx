'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type {
  AiMetricsModeFilter,
  AiMetricsResponseDto,
  MeDto,
} from '@supportdesk/contracts';
import { AppHeader } from '../../components/AppHeader';
import { ErrorBanner } from '../../components/ErrorBanner';
import { apiRequest, formatVietnamTime } from '../../lib/api-client';

function formatMicrosUsd(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(4)}`;
}

export default function MetricsPage() {
  const router = useRouter();
  const [me, setMe] = useState<MeDto | null>(null);
  const [metrics, setMetrics] = useState<AiMetricsResponseDto | null>(null);
  const [modeFilter, setModeFilter] = useState<AiMetricsModeFilter>('all');
  const [modelFilter, setModelFilter] = useState('');
  const [fromFilter, setFromFilter] = useState('');
  const [toFilter, setToFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorState, setErrorState] = useState<{ msg: string; reqId?: string } | null>(null);

  const loadMetrics = useCallback(async () => {
    setLoading(true);
    setErrorState(null);

    const params = new URLSearchParams();
    params.set('mode', modeFilter);
    if (modelFilter.trim()) params.set('modelId', modelFilter.trim());
    if (fromFilter) params.set('from', new Date(`${fromFilter}T00:00:00.000Z`).toISOString());
    if (toFilter) params.set('to', new Date(`${toFilter}T23:59:59.999Z`).toISOString());

    const res = await apiRequest<AiMetricsResponseDto>(`/metrics/ai?${params.toString()}`);
    setLoading(false);

    if (!res.ok) {
      if (res.status === 401) {
        router.replace('/login');
        return;
      }
      setMetrics(null);
      setErrorState({
        msg:
          res.status === 403
            ? 'Chỉ ADMIN mới có quyền xem trang QA / AI Metrics.'
            : res.error.message,
        reqId: res.requestId,
      });
      return;
    }

    setMetrics(res.data);
  }, [fromFilter, modeFilter, modelFilter, router, toFilter]);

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
      await loadMetrics();
    }
    void init();
    return () => {
      active = false;
    };
  }, [loadMetrics, router]);

  function handleApplyFilter(e: FormEvent) {
    e.preventDefault();
    void loadMetrics();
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
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
            flexWrap: 'wrap',
            marginBottom: '1rem',
          }}
        >
          <div>
            <h1 style={{ margin: 0, fontSize: '1.35rem' }}>
              QA &amp; AI Metrics ({me.workspace.code})
            </h1>
            <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.88rem', color: 'var(--muted)' }}>
              Tách biệt rõ chi phí Mock và Live; giá trị chưa xác định được ghi{' '}
              <code>unknown</code>, không giả lập bằng $0.
            </p>
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => void loadMetrics()}
            disabled={loading}
          >
            Làm mới
          </button>
        </div>

        <section className="card" style={{ marginBottom: '1rem' }} aria-label="Bộ lọc metrics">
          <form
            onSubmit={handleApplyFilter}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: '0.75rem',
              alignItems: 'end',
            }}
          >
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="metrics-mode">Chế độ (Mode)</label>
              <select
                id="metrics-mode"
                className="select"
                value={modeFilter}
                onChange={(e) => setModeFilter(e.target.value as AiMetricsModeFilter)}
              >
                <option value="all">Tất cả (mock + live)</option>
                <option value="mock">Mock</option>
                <option value="live">Live</option>
              </select>
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="metrics-model">Model ID</label>
              <input
                id="metrics-model"
                className="input"
                placeholder="VD: mock-fixture-v1"
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="metrics-from">Từ ngày (UTC)</label>
              <input
                id="metrics-from"
                type="date"
                className="input"
                value={fromFilter}
                onChange={(e) => setFromFilter(e.target.value)}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="metrics-to">Đến ngày (UTC)</label>
              <input
                id="metrics-to"
                type="date"
                className="input"
                value={toFilter}
                onChange={(e) => setToFilter(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              Áp dụng lọc
            </button>
          </form>
        </section>

        {errorState ? (
          <ErrorBanner
            message={errorState.msg}
            requestId={errorState.reqId}
            onReload={() => void loadMetrics()}
          />
        ) : null}

        {loading ? (
          <div className="card">Đang tải số liệu AI metrics...</div>
        ) : !metrics ? null : metrics.totals.totalRuns === 0 ? (
          <div className="card">Chưa có dữ liệu AI generation run nào khớp bộ lọc.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <section
              className="card"
              aria-label="Tổng quan vận hành AI"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                gap: '0.75rem',
              }}
            >
              <div>
                <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>Tổng runs</div>
                <strong style={{ fontSize: '1.25rem' }}>{metrics.totals.totalRuns}</strong>
                <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                  OK: {metrics.totals.succeededRuns} · Fail: {metrics.totals.failedRuns} · Cancel:{' '}
                  {metrics.totals.cancelledRuns}
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>Mock Usage</div>
                <strong style={{ fontSize: '1.25rem' }}>{metrics.totals.mockTokens} tokens</strong>
                <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                  {metrics.totals.mockAttempts} attempts · Không tính phí live ($0)
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>Live Usage</div>
                <strong style={{ fontSize: '1.25rem' }}>{metrics.totals.liveTokens} tokens</strong>
                <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                  {metrics.totals.liveAttempts} attempts · Pricing: {metrics.pricingVersion}
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>Live Estimated Cost</div>
                <strong style={{ fontSize: '1.25rem' }}>
                  {metrics.totals.hasUnknownLiveCost && metrics.totals.liveKnownCostMicros === 0
                    ? 'unknown'
                    : formatMicrosUsd(metrics.totals.liveKnownCostMicros)}
                </strong>
                {metrics.totals.hasUnknownLiveCost ? (
                  <div style={{ fontSize: '0.8rem', color: 'var(--warn)' }}>
                    Bao gồm bản ghi unknown cost/tokens
                  </div>
                ) : null}
              </div>
            </section>

            <section className="card" aria-label="Chi tiết theo model">
              <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Thống kê theo Model</h2>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border)' }}>
                      <th style={{ padding: '0.45rem' }}>Mode</th>
                      <th style={{ padding: '0.45rem' }}>Provider / Model</th>
                      <th style={{ padding: '0.45rem' }}>Attempts</th>
                      <th style={{ padding: '0.45rem' }}>Tokens</th>
                      <th style={{ padding: '0.45rem' }}>Avg Latency</th>
                      <th style={{ padding: '0.45rem' }}>Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {metrics.byModel.map((row) => (
                      <tr
                        key={`${row.mode}:${row.provider}:${row.modelId}`}
                        style={{ borderBottom: '1px solid var(--border)' }}
                      >
                        <td style={{ padding: '0.45rem' }}>
                          <span className="badge">{row.mode.toUpperCase()}</span>
                        </td>
                        <td style={{ padding: '0.45rem' }}>
                          <code>{row.provider}</code> / <code>{row.modelId}</code>
                        </td>
                        <td style={{ padding: '0.45rem' }}>{row.attempts}</td>
                        <td style={{ padding: '0.45rem' }}>{row.tokens}</td>
                        <td style={{ padding: '0.45rem' }}>
                          {row.avgLatencyMs !== null ? `${row.avgLatencyMs} ms` : '—'}
                        </td>
                        <td style={{ padding: '0.45rem' }}>
                          {row.mode === 'mock'
                            ? 'mock ($0)'
                            : row.hasUnknownCost
                              ? row.knownCostMicros > 0
                                ? `${formatMicrosUsd(row.knownCostMicros)} + unknown`
                                : 'unknown'
                              : formatMicrosUsd(row.knownCostMicros)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="card" aria-label="Danh sách AI runs gần đây">
              <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Runs gần đây</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {metrics.recentRuns.map((r) => (
                  <div
                    key={r.id}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: '6px',
                      padding: '0.55rem 0.75rem',
                      fontSize: '0.86rem',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: '0.5rem',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div>
                        <span className="badge">{r.mode.toUpperCase()}</span>{' '}
                        <span className="badge">{r.status}</span>{' '}
                        {r.modelId ? <code>{r.modelId}</code> : null}{' '}
                        {r.promptVersion ? <span>· prompt {r.promptVersion}</span> : null}
                      </div>
                      <span style={{ color: 'var(--muted)' }}>{formatVietnamTime(r.createdAt)}</span>
                    </div>
                    <div style={{ marginTop: '0.25rem', color: 'var(--muted)' }}>
                      Tokens: {r.totalTokens ?? 'unknown'} · Cost:{' '}
                      {r.mode === 'mock'
                        ? 'mock ($0)'
                        : r.estimatedCostMicros !== null
                          ? formatMicrosUsd(r.estimatedCostMicros)
                          : 'unknown'}
                      {r.errorCode ? ` · Error: ${r.errorCode}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </main>
    </>
  );
}


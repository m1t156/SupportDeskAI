'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type {
  DocumentDto,
  DocumentVersionDetailDto,
  MeDto,
} from '@supportdesk/contracts';
import { AppHeader } from '../../components/AppHeader';
import { ErrorBanner } from '../../components/ErrorBanner';
import {
  apiRequest,
  apiUploadForm,
  formatVietnamTime,
} from '../../lib/api-client';

export default function KnowledgePage() {
  const router = useRouter();
  const [me, setMe] = useState<MeDto | null>(null);
  const [docs, setDocs] = useState<DocumentDto[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<DocumentVersionDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorState, setErrorState] = useState<{ msg: string; reqId?: string } | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Admin upload form
  const [uploadTitle, setUploadTitle] = useState('');
  const [targetDocumentId, setTargetDocumentId] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);

  const reloadDocuments = useCallback(async () => {
    const res = await apiRequest<DocumentDto[]>('/documents');
    if (!res.ok) {
      if (res.status === 401) {
        router.replace('/login');
        return;
      }
      setErrorState({ msg: res.error.message, reqId: res.requestId });
      return;
    }
    setDocs(res.data);
  }, [router]);

  useEffect(() => {
    let active = true;
    async function init() {
      const meRes = await apiRequest<MeDto>('/me');
      if (!active) return;
      if (!meRes.ok) {
        router.replace('/login');
        return;
      }
      const docsRes = await apiRequest<DocumentDto[]>('/documents');
      if (!active) return;
      setMe(meRes.data);
      if (!docsRes.ok) {
        setErrorState({ msg: docsRes.error.message, reqId: docsRes.requestId });
      } else {
        setDocs(docsRes.data);
      }
      setLoading(false);
    }
    void init();
    return () => {
      active = false;
    };
  }, [router]);

  const hasProcessing = docs.some((d) =>
    d.versions.some((v) => v.processingStatus === 'PROCESSING'),
  );

  useEffect(() => {
    if (!hasProcessing) return;
    const timer = setInterval(() => {
      void reloadDocuments();
    }, 1500);
    return () => clearInterval(timer);
  }, [hasProcessing, reloadDocuments]);

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!uploadFile) {
      setErrorState({ msg: 'Vui lòng chọn file .txt, .md hoặc .pdf.' });
      return;
    }
    setBusy(true);
    setErrorState(null);
    setStatusNote(null);

    const formData = new FormData();
    if (uploadTitle.trim()) {
      formData.set('title', uploadTitle.trim());
    }
    if (targetDocumentId) {
      formData.set('documentId', targetDocumentId);
    }
    formData.set('file', uploadFile);

    const res = await apiUploadForm<{
      documentId: string;
      versionId: string;
      ingestionRunId: string;
      processingStatus: string;
    }>('/documents', formData);
    setBusy(false);

    if (!res.ok) {
      setErrorState({ msg: res.error.message, reqId: res.requestId });
      return;
    }

    setUploadTitle('');
    setTargetDocumentId('');
    setUploadFile(null);
    setFileInputKey((k) => k + 1);
    setStatusNote(
      `Đã tiếp nhận upload (202): version ${res.data.versionId} đang ở trạng thái ${res.data.processingStatus}.`,
    );
    await reloadDocuments();
  }

  async function handleInspectVersion(versionId: string) {
    setErrorState(null);
    const res = await apiRequest<DocumentVersionDetailDto>(`/document-versions/${versionId}`);
    if (!res.ok) {
      setErrorState({ msg: res.error.message, reqId: res.requestId });
      return;
    }
    setSelectedDetail(res.data);
  }

  async function handlePublish(doc: DocumentDto, versionId: string) {
    setBusy(true);
    setErrorState(null);
    setStatusNote(null);
    const res = await apiRequest<{
      documentId: string;
      activeVersionId: string;
      kbRevision: number;
    }>(`/documents/${doc.id}/publish`, {
      method: 'POST',
      body: {
        versionId,
        expectedKbRevision: doc.kbRevision,
      },
    });
    setBusy(false);

    if (!res.ok) {
      setErrorState({ msg: res.error.message, reqId: res.requestId });
      await reloadDocuments();
      return;
    }

    setStatusNote(
      `Đã publish phiên bản làm active (kbRevision mới: ${res.data.kbRevision}).`,
    );
    await reloadDocuments();
  }

  async function handleArchive(doc: DocumentDto) {
    setBusy(true);
    setErrorState(null);
    setStatusNote(null);
    const res = await apiRequest<{
      documentId: string;
      archivedAt: string;
      kbRevision: number;
    }>(`/documents/${doc.id}/archive`, {
      method: 'POST',
      body: { expectedKbRevision: doc.kbRevision },
    });
    setBusy(false);

    if (!res.ok) {
      setErrorState({ msg: res.error.message, reqId: res.requestId });
      await reloadDocuments();
      return;
    }

    setStatusNote(`Đã archive tài liệu "${doc.title}" (kbRevision mới: ${res.data.kbRevision}).`);
    await reloadDocuments();
  }

  if (loading) {
    return (
      <main className="container">
        <p>Đang tải kho tài liệu chính sách...</p>
      </main>
    );
  }

  const currentKbRevision = docs[0]?.kbRevision ?? 1;

  return (
    <>
      {me ? <AppHeader me={me} /> : null}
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
            <h1 style={{ margin: 0, fontSize: '1.35rem' }}>Kho tài liệu chính sách</h1>
            <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.88rem', color: 'var(--muted)' }}>
              Workspace KB revision hiện tại: <strong>v{currentKbRevision}</strong> · READY ≠
              PUBLISHED (chỉ bản được Publish mới dùng cho truy xuất AI)
            </p>
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => void reloadDocuments()}
            disabled={busy}
          >
            Làm mới
          </button>
        </div>

        {errorState ? (
          <ErrorBanner
            message={errorState.msg}
            requestId={errorState.reqId}
            onReload={() => void reloadDocuments()}
          />
        ) : null}

        {statusNote ? (
          <div className="card" style={{ borderColor: 'var(--ok)', marginBottom: '1rem' }} role="status">
            {statusNote}
          </div>
        ) : null}

        {me?.role === 'ADMIN' ? (
          <section className="card" style={{ marginBottom: '1rem' }} aria-label="Tải lên tài liệu (ADMIN)">
            <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>
              Tải lên tài liệu / phiên bản mới (ADMIN)
            </h2>
            <form onSubmit={(e) => void handleUpload(e)}>
              <div className="field">
                <label htmlFor="doc-target-select">Cập nhật tài liệu có sẵn (tùy chọn)</label>
                <select
                  id="doc-target-select"
                  className="select"
                  value={targetDocumentId}
                  onChange={(e) => setTargetDocumentId(e.target.value)}
                  disabled={busy}
                >
                  <option value="">Tạo tài liệu mới</option>
                  {docs
                    .filter((d) => d.archivedAt === null)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title} ({d.code ?? d.id.slice(0, 8)})
                      </option>
                    ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="doc-title">Tiêu đề tài liệu</label>
                <input
                  id="doc-title"
                  className="input"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="VD: Chính sách hoàn trả 2026 (bỏ trống sẽ lấy tên file)"
                  disabled={busy || Boolean(targetDocumentId)}
                />
              </div>
              <div className="field">
                <label htmlFor="doc-file">Chọn file (.txt, .md, hoặc PDF text tối đa 5 MiB / 50 trang)</label>
                <input
                  key={fileInputKey}
                  id="doc-file"
                  type="file"
                  accept=".txt,.md,.pdf,text/plain,text/markdown,application/pdf"
                  disabled={busy}
                  onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy || !uploadFile}>
                {busy ? 'Đang tải lên...' : 'Tải lên & xử lý bất đồng bộ'}
              </button>
            </form>
          </section>
        ) : null}

        <div className="grid-2" style={{ alignItems: 'start' }}>
          <section style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            {docs.length === 0 ? (
              <div className="card">
                <p style={{ margin: 0, color: 'var(--muted)' }}>
                  Chưa có tài liệu chính sách nào trong workspace này.
                </p>
              </div>
            ) : (
              docs.map((doc) => (
                <article key={doc.id} className="card">
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: '0.5rem',
                      alignItems: 'flex-start',
                      flexWrap: 'wrap',
                      marginBottom: '0.5rem',
                    }}
                  >
                    <div>
                      <h2 style={{ margin: 0, fontSize: '1.05rem' }}>{doc.title}</h2>
                      <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                        {doc.code ?? doc.id} · cập nhật {formatVietnamTime(doc.updatedAt)}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                      {doc.archivedAt ? (
                        <span className="badge" style={{ color: 'var(--danger)' }}>
                          ARCHIVED
                        </span>
                      ) : doc.activeVersionId ? (
                        <span className="badge" style={{ color: 'var(--ok)' }}>
                          PUBLISHED
                        </span>
                      ) : (
                        <span className="badge">CHƯA PUBLISH</span>
                      )}
                      {me?.role === 'ADMIN' && !doc.archivedAt ? (
                        <button
                          type="button"
                          className="btn btn-danger"
                          disabled={busy}
                          onClick={() => void handleArchive(doc)}
                        >
                          Archive
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    {doc.versions.map((v) => {
                      const isActive = doc.activeVersionId === v.id;
                      const canPublish =
                        me?.role === 'ADMIN' &&
                        doc.archivedAt === null &&
                        v.processingStatus === 'READY' &&
                        !isActive;
                      return (
                        <div
                          key={v.id}
                          style={{
                            border: '1px solid var(--border)',
                            borderRadius: '6px',
                            padding: '0.55rem 0.7rem',
                            background: isActive ? '#f0fdf4' : '#ffffff',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              gap: '0.5rem',
                              flexWrap: 'wrap',
                              alignItems: 'center',
                            }}
                          >
                            <div style={{ fontSize: '0.88rem' }}>
                              <strong>v{v.versionNo}</strong> · {v.originalFilename} (
                              {Math.max(1, Math.round(v.sizeBytes / 1024))} KB)
                            </div>
                            <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                              <span className="badge">{v.processingStatus}</span>
                              {isActive ? (
                                <span className="badge" style={{ color: 'var(--ok)' }}>
                                  ACTIVE
                                </span>
                              ) : null}
                              {typeof v.chunkCount === 'number' ? (
                                <span className="badge">{v.chunkCount} chunks</span>
                              ) : null}
                            </div>
                          </div>

                          {v.errorCode ? (
                            <div style={{ fontSize: '0.82rem', color: 'var(--danger)', marginTop: '0.25rem' }}>
                              Lỗi ingestion: <code>{v.errorCode}</code>
                            </div>
                          ) : null}

                          <div
                            style={{
                              display: 'flex',
                              gap: '0.5rem',
                              marginTop: '0.45rem',
                              flexWrap: 'wrap',
                            }}
                          >
                            <button
                              type="button"
                              className="btn"
                              onClick={() => void handleInspectVersion(v.id)}
                            >
                              Xem chunks
                            </button>
                            <a
                              className="btn"
                              href={`/api/v1/document-versions/${v.id}/source`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Tải file gốc
                            </a>
                            {me?.role === 'ADMIN' ? (
                              <button
                                type="button"
                                className="btn btn-primary"
                                disabled={!canPublish || busy}
                                onClick={() => void handlePublish(doc, v.id)}
                              >
                                {isActive ? 'Đang Publish' : 'Publish'}
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </article>
              ))
            )}
          </section>

          <aside className="card" aria-label="Chi tiết phiên bản & chunks">
            <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Xem trước nội dung chunks</h2>
            {!selectedDetail ? (
              <p style={{ margin: 0, color: 'var(--muted)', fontSize: '0.9rem' }}>
                Chọn <strong>Xem chunks</strong> ở một phiên bản tài liệu để kiểm tra các đoạn
                văn bản đã tách trước khi Publish.
              </p>
            ) : (
              <div>
                <div style={{ fontSize: '0.9rem', marginBottom: '0.6rem' }}>
                  <strong>{selectedDetail.documentTitle}</strong> · v{selectedDetail.versionNo} (
                  {selectedDetail.processingStatus})
                </div>
                {selectedDetail.chunks.length === 0 ? (
                  <p style={{ fontSize: '0.88rem', color: 'var(--muted)' }}>
                    Không có chunk nào ({selectedDetail.errorCode ?? 'chưa xử lý xong'}).
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                    {selectedDetail.chunks.map((c) => (
                      <div
                        key={c.id}
                        style={{
                          border: '1px solid var(--border)',
                          borderRadius: '6px',
                          padding: '0.6rem',
                          fontSize: '0.86rem',
                        }}
                      >
                        <div style={{ color: 'var(--muted)', marginBottom: '0.25rem' }}>
                          Chunk #{c.ordinal}
                          {c.page !== null ? ` · Trang ${c.page}` : ''}
                          {c.section ? ` · ${c.section}` : ''}
                        </div>
                        <div style={{ whiteSpace: 'pre-wrap' }}>{c.text}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </aside>
        </div>
      </main>
    </>
  );
}


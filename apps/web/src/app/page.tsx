export default function HomePage() {
  return (
    <main>
      <h1>SupportDesk AI</h1>
      <p>
        Trạng thái: <strong>M0 Setup &amp; Contracts</strong> (chưa triển khai giao diện
        nghiệp vụ M1–M5).
      </p>
      <ul>
        <li>
          API liveness: <code>GET /api/v1/health/live</code>
        </li>
        <li>
          API readiness: <code>GET /api/v1/health/ready</code>
        </li>
      </ul>
    </main>
  );
}


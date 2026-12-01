import type { Clock } from '@supportdesk/domain';

export interface LoginRateLimiterConfig {
  maxFailures: number;
  windowMs: number;
}

export class InMemoryLoginRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(
    private readonly config: LoginRateLimiterConfig,
    private readonly clock: Clock,
  ) {}

  private buildKey(ip: string, email: string): string {
    return `${ip}::${email.trim().toLowerCase()}`;
  }

  private prune(key: string, nowMs: number): number[] {
    const cutoff = nowMs - this.config.windowMs;
    const list = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);
    if (list.length === 0) {
      this.buckets.delete(key);
    } else {
      this.buckets.set(key, list);
    }
    return list;
  }

  check(ip: string, email: string): { allowed: boolean; retryAfterSeconds: number } {
    const nowMs = this.clock.now().getTime();
    const key = this.buildKey(ip, email);
    const recent = this.prune(key, nowMs);
    if (recent.length >= this.config.maxFailures) {
      const oldest = recent[0] ?? nowMs;
      const remainingMs = Math.max(1000, oldest + this.config.windowMs - nowMs);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(remainingMs / 1000),
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  recordFailure(ip: string, email: string): void {
    const nowMs = this.clock.now().getTime();
    const key = this.buildKey(ip, email);
    const recent = this.prune(key, nowMs);
    recent.push(nowMs);
    this.buckets.set(key, recent);
  }

  resetAccount(ip: string, email: string): void {
    this.buckets.delete(this.buildKey(ip, email));
  }

  resetAll(): void {
    this.buckets.clear();
  }
}


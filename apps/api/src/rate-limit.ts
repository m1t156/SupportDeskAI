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

export interface GenerationRateLimiterConfig {
  maxPerUserPerMin: number;
  maxPerWorkspacePerMin: number;
  windowMs?: number;
}

export class InMemoryGenerationRateLimiter {
  private readonly userBuckets = new Map<string, number[]>();
  private readonly workspaceBuckets = new Map<string, number[]>();
  private readonly windowMs: number;

  constructor(
    private readonly config: GenerationRateLimiterConfig,
    private readonly clock: Clock,
  ) {
    this.windowMs = config.windowMs ?? 60_000;
  }

  private prune(map: Map<string, number[]>, key: string, nowMs: number): number[] {
    const cutoff = nowMs - this.windowMs;
    const recent = (map.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length === 0) {
      map.delete(key);
    } else {
      map.set(key, recent);
    }
    return recent;
  }

  checkAndConsume(workspaceId: string, userId: string): { allowed: boolean; scope?: 'user' | 'workspace' } {
    const nowMs = this.clock.now().getTime();
    const userKey = `${workspaceId}:${userId}`;
    const userRecent = this.prune(this.userBuckets, userKey, nowMs);
    if (userRecent.length >= this.config.maxPerUserPerMin) {
      return { allowed: false, scope: 'user' };
    }

    const wsRecent = this.prune(this.workspaceBuckets, workspaceId, nowMs);
    if (wsRecent.length >= this.config.maxPerWorkspacePerMin) {
      return { allowed: false, scope: 'workspace' };
    }

    userRecent.push(nowMs);
    wsRecent.push(nowMs);
    this.userBuckets.set(userKey, userRecent);
    this.workspaceBuckets.set(workspaceId, wsRecent);
    return { allowed: true };
  }

  resetAll(): void {
    this.userBuckets.clear();
    this.workspaceBuckets.clear();
  }
}


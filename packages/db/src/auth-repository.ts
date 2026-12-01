import type { Role } from '@supportdesk/contracts';
import type { PrismaClient } from '../generated/prisma/client.js';

export interface AuthSessionRecord {
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
  workspaceId: string;
  workspaceCode: string;
  workspaceName: string;
  role: Role;
  csrfToken: string;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
}

export class AuthRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findActiveUserMembershipByEmail(emailNormalized: string): Promise<{
    userId: string;
    email: string;
    displayName: string;
    passwordHash: string;
    isActive: boolean;
    workspaceId: string;
    workspaceCode: string;
    workspaceName: string;
    role: Role;
  } | null> {
    const user = await this.prisma.user.findUnique({
      where: { email: emailNormalized },
      include: {
        memberships: {
          include: { workspace: true },
          orderBy: { createdAt: 'asc' },
          take: 1,
        },
      },
    });
    if (!user || !user.isActive || user.memberships.length === 0) {
      return null;
    }
    const membership = user.memberships[0]!;
    return {
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      passwordHash: user.passwordHash,
      isActive: user.isActive,
      workspaceId: membership.workspaceId,
      workspaceCode: membership.workspace.code,
      workspaceName: membership.workspace.name,
      role: membership.role,
    };
  }

  async createSession(input: {
    tokenHash: string;
    userId: string;
    workspaceId: string;
    csrfToken: string;
    idleExpiresAt: Date;
    absoluteExpiresAt: Date;
  }): Promise<string> {
    const session = await this.prisma.session.create({
      data: {
        tokenHash: input.tokenHash,
        userId: input.userId,
        activeWorkspaceId: input.workspaceId,
        csrfToken: input.csrfToken,
        idleExpiresAt: input.idleExpiresAt,
        absoluteExpiresAt: input.absoluteExpiresAt,
      },
    });
    return session.id;
  }

  async findValidSessionByTokenHash(
    tokenHash: string,
    now: Date,
  ): Promise<AuthSessionRecord | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash },
      include: {
        user: true,
        activeWorkspace: true,
      },
    });
    if (!session || !session.user.isActive || session.revokedAt !== null) {
      return null;
    }
    if (session.idleExpiresAt <= now || session.absoluteExpiresAt <= now) {
      return null;
    }
    const membership = await this.prisma.membership.findUnique({
      where: {
        userId_workspaceId: {
          userId: session.userId,
          workspaceId: session.activeWorkspaceId,
        },
      },
    });
    if (!membership) {
      return null;
    }
    return {
      sessionId: session.id,
      userId: session.userId,
      email: session.user.email,
      displayName: session.user.displayName,
      workspaceId: session.activeWorkspaceId,
      workspaceCode: session.activeWorkspace.code,
      workspaceName: session.activeWorkspace.name,
      role: membership.role,
      csrfToken: session.csrfToken,
      idleExpiresAt: session.idleExpiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    };
  }

  async extendSessionIdleExpiry(sessionId: string, nextIdleExpiresAt: Date): Promise<void> {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { idleExpiresAt: nextIdleExpiresAt },
    });
  }

  async rotateSessionCsrf(sessionId: string, csrfToken: string): Promise<void> {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { csrfToken },
    });
  }

  async revokeSession(sessionId: string, revokedAt: Date): Promise<void> {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { revokedAt },
    });
  }
}


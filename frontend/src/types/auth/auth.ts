export type Role = 'ADMIN' | 'USER' | 'GUEST';

export type AuthUser = {
  userTagId: string;
  username: string;
  email: string;
  role: Role;
  avatarUrl: string | null;
  emailVerified?: boolean;
  twoFactorEnabled?: boolean;
  hasPassword?: boolean;
};

export type SessionResponse = {
  user: AuthUser | null;
  expiresAt?: number;
};
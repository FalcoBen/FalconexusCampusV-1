import { createHash } from 'node:crypto';


const PROFILE_PREFIX = 'auth:profile:';

const SESSION_PREFIX = 'auth:session:';

export const sessionCacheKey = (token: string) =>
  `${SESSION_PREFIX}${createHash('sha256').update(token).digest('hex')}`;

export const sessionCacheKeyFromHash = (tokenHash: string) =>
  `${SESSION_PREFIX}${tokenHash}`;

export const profileCacheKey = (userId: number) => `${PROFILE_PREFIX}${userId}`;

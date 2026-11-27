import { createHash } from 'node:crypto';


const PROFILE_PREFIX = 'auth:profile:';

const SESSION_PREFIX = 'auth:session:';

/** Key by the token HASH, never the raw cookie value. */
export const sessionCacheKey = (token: string) =>
  `${SESSION_PREFIX}${createHash('sha256').update(token).digest('hex')}`;

/** Same key from an already-hashed token (the value stored in `auth.sessions`),
 *  so a bulk delete can evict cache entries without the raw tokens. */
export const sessionCacheKeyFromHash = (tokenHash: string) =>
  `${SESSION_PREFIX}${tokenHash}`;

export const profileCacheKey = (userId: number) => `${PROFILE_PREFIX}${userId}`;

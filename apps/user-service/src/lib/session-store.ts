import type { Result } from 'ioredis';
import { redis } from '@/db/redis';
import { ENV_CONFIG } from '@/constants';

/**
 * Sessions live only in Redis; every key expires with the refresh token.
 *   sess:<sessionId>   hash  { userId, rtHash, createdAt }   one signed-in device
 *   rt:<rtHash>        string -> sessionId        refresh-token lookup
 *   usess:<userId>     zset  sessionId -> loginAt  a user's devices, oldest first
 * The refresh-token hash is stored, never the token. A session keeps its id
 * when the refresh token rotates, so a device keeps its slot.
 * Rotation keeps the replaced token's `rt:` key for a short grace period, so a
 * retried or parallel refresh still works (see rotateSession). A session also
 * dies `sessionMaxAgeDays` after sign-in, however often it is refreshed.
 *
 * Scripts run atomically and build key names themselves, so they assume one
 * Redis node, not Redis Cluster.
 * shortcut: Redis is the only record, so a Redis flush signs everyone out; add AOF/replicas before relying on it.
 */
declare module 'ioredis' {
  interface RedisCommander<Context> {
    createSession(
      userId: string,
      sessionId: string,
      rtHash: string,
      ttlSeconds: number,
      nowMs: number,
      maxSessions: number
    ): Result<number, Context>;
    rotateSession(
      oldRtHash: string,
      newRtHash: string,
      ttlSeconds: number,
      nowMs: number,
      maxAgeMs: number,
      graceSeconds: number
    ): Result<[string, string] | null, Context>;
    revokeSession(sessionId: string): Result<number, Context>;
    revokeUserSessions(userId: string): Result<number, Context>;
  }
}

/* Deletes one session's keys; shared by the scripts below. Pass userId nil to leave the zset alone. */
const DROP_SESSION = `
local function drop(id, userId)
  local rt = redis.call('HGET', 'sess:' .. id, 'rtHash')
  if rt then redis.call('DEL', 'rt:' .. rt) end
  redis.call('DEL', 'sess:' .. id)
  if userId then redis.call('ZREM', 'usess:' .. userId, id) end
end
`;

redis.defineCommand('createSession', {
  numberOfKeys: 0,
  lua: `${DROP_SESSION}
    local userId, id, rt, ttl, now, max = ARGV[1], ARGV[2], ARGV[3], tonumber(ARGV[4]), ARGV[5], tonumber(ARGV[6])
    local zset = 'usess:' .. userId
    -- forget devices whose refresh token already expired
    for _, other in ipairs(redis.call('ZRANGE', zset, 0, -1)) do
      if redis.call('EXISTS', 'sess:' .. other) == 0 then redis.call('ZREM', zset, other) end
    end
    redis.call('HSET', 'sess:' .. id, 'userId', userId, 'rtHash', rt, 'createdAt', now)
    redis.call('EXPIRE', 'sess:' .. id, ttl)
    redis.call('SET', 'rt:' .. rt, id, 'EX', ttl)
    redis.call('ZADD', zset, now, id)
    redis.call('EXPIRE', zset, ttl)
    -- over the device limit: drop the oldest logins
    local over = redis.call('ZCARD', zset) - max
    if over > 0 then
      for _, old in ipairs(redis.call('ZRANGE', zset, 0, over - 1)) do drop(old, userId) end
      return over
    end
    return 0
  `,
});

/*
 * Returns { sessionId, userId }, or nil if the token is unknown, expired, replaced
 * for longer than the grace period, or the session is past its maximum age.
 * ARGV: old hash, new hash, ttl s, now ms, max age ms, grace s.
 * The new hash is derived from the old token, so a retry of the same refresh
 * arrives with the same new hash: it matches the stored one and succeeds again.
 */
redis.defineCommand('rotateSession', {
  numberOfKeys: 0,
  lua: `${DROP_SESSION}
    local id = redis.call('GET', 'rt:' .. ARGV[1])
    if not id then return nil end
    local sess = 'sess:' .. id
    local f = redis.call('HMGET', sess, 'userId', 'rtHash', 'createdAt')
    local userId, current = f[1], f[2]
    if not userId then return nil end
    local ttl, now = tonumber(ARGV[3]), tonumber(ARGV[4])
    local left = math.ceil(((tonumber(f[3]) or now) + tonumber(ARGV[5]) - now) / 1000)
    if left <= 0 then
      drop(id, userId)
      return nil
    end
    if left < ttl then ttl = left end
    if current == ARGV[1] then
      redis.call('EXPIRE', 'rt:' .. ARGV[1], tonumber(ARGV[6]))
      redis.call('SET', 'rt:' .. ARGV[2], id, 'EX', ttl)
      redis.call('HSET', sess, 'rtHash', ARGV[2])
    elseif current ~= ARGV[2] then
      return nil
    end
    redis.call('EXPIRE', sess, ttl)
    redis.call('EXPIRE', 'usess:' .. userId, tonumber(ARGV[3]))
    return { id, userId }
  `,
});

redis.defineCommand('revokeSession', {
  numberOfKeys: 0,
  lua: `${DROP_SESSION}
    drop(ARGV[1], redis.call('HGET', 'sess:' .. ARGV[1], 'userId'))
    return 1
  `,
});

redis.defineCommand('revokeUserSessions', {
  numberOfKeys: 0,
  lua: `${DROP_SESSION}
    for _, id in ipairs(redis.call('ZRANGE', 'usess:' .. ARGV[1], 0, -1)) do drop(id, nil) end
    redis.call('DEL', 'usess:' .. ARGV[1])
    return 1
  `,
});

const ttlSeconds = () => ENV_CONFIG.jwt.refreshTokenExpiryDays * 24 * 60 * 60;

export const sessionStore = {
  /** Registers a device; if the user is over the device limit, the oldest sessions are dropped. */
  async create(userId: string, sessionId: string, rtHash: string) {
    await redis.createSession(
      userId,
      sessionId,
      rtHash,
      ttlSeconds(),
      Date.now(),
      ENV_CONFIG.maxSessionsPerUser
    );
  },

  /**
   * Swaps the refresh token on its session. Null if the old token is unknown,
   * expired, replaced longer ago than the grace period, or the session hit its max age.
   */
  async rotate(oldRtHash: string, newRtHash: string) {
    const { sessionMaxAgeDays, refreshGraceSeconds } = ENV_CONFIG.jwt;
    const result = await redis.rotateSession(
      oldRtHash,
      newRtHash,
      ttlSeconds(),
      Date.now(),
      sessionMaxAgeDays * 24 * 60 * 60 * 1000,
      refreshGraceSeconds
    );
    return result ? { sessionId: result[0], userId: result[1] } : null;
  },

  /** False once the session is revoked, evicted or expired. Throws if Redis is unreachable. */
  async isActive(sessionId: string) {
    return (await redis.exists(`sess:${sessionId}`)) === 1;
  },

  async revoke(sessionId: string) {
    await redis.revokeSession(sessionId);
  },

  /** Signs the user out everywhere (password reset, account deactivation). */
  async revokeAllForUser(userId: string) {
    await redis.revokeUserSessions(userId);
  },
};

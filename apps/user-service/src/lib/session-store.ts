import type { Result } from 'ioredis';
import { redis } from '@/db/redis';
import { ENV_CONFIG } from '@/constants';

/**
 * Sessions live only in Redis; every key expires with the refresh token.
 *   sess:<sessionId>   hash  { userId, rtHash }   one signed-in device
 *   rt:<rtHash>        string -> sessionId        refresh-token lookup
 *   usess:<userId>     zset  sessionId -> loginAt  a user's devices, oldest first
 * The refresh-token hash is stored, never the token. A session keeps its id
 * when the refresh token rotates, so a device keeps its slot.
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
    rotateSession(oldRtHash: string, newRtHash: string, ttlSeconds: number): Result<[string, string] | null, Context>;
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
    redis.call('HSET', 'sess:' .. id, 'userId', userId, 'rtHash', rt)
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

/* Returns { sessionId, userId }, or nil if the token is unknown, used or expired. */
redis.defineCommand('rotateSession', {
  numberOfKeys: 0,
  lua: `
    local id = redis.call('GET', 'rt:' .. ARGV[1])
    if not id then return nil end
    local userId = redis.call('HGET', 'sess:' .. id, 'userId')
    if not userId then return nil end
    local ttl = tonumber(ARGV[3])
    redis.call('DEL', 'rt:' .. ARGV[1])
    redis.call('SET', 'rt:' .. ARGV[2], id, 'EX', ttl)
    redis.call('HSET', 'sess:' .. id, 'rtHash', ARGV[2])
    redis.call('EXPIRE', 'sess:' .. id, ttl)
    redis.call('EXPIRE', 'usess:' .. userId, ttl)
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
    await redis.createSession(userId, sessionId, rtHash, ttlSeconds(), Date.now(), ENV_CONFIG.maxSessionsPerUser);
  },

  /** Swaps the refresh token on its session. Null if the old token is unknown, already used or expired. */
  async rotate(oldRtHash: string, newRtHash: string) {
    const result = await redis.rotateSession(oldRtHash, newRtHash, ttlSeconds());
    return result ? { sessionId: result[0], userId: result[1] } : null;
  },

  async revoke(sessionId: string) {
    await redis.revokeSession(sessionId);
  },

  /** Signs the user out everywhere (password reset, account deactivation). */
  async revokeAllForUser(userId: string) {
    await redis.revokeUserSessions(userId);
  },
};

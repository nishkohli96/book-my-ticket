import {
  pgTable,
  pgEnum,
  text,
  varchar,
  inet,
  timestamp,
  index
} from 'drizzle-orm/pg-core';
import { SessionRevocationReason } from '@/types';
import { usersSchema } from './user';

export const sessionRevocationReasonEnum = pgEnum('session_revocation_reason', SessionRevocationReason);

/**
 * Durable record of every session, for device lists and audit. Redis
 * (lib/session-store) stays the source of truth for whether a token works;
 * this table is written alongside it and never read on the auth path.
 * A row with no revokedAt and a past expiresAt simply expired.
 */
export const userSessionsSchema = pgTable(
  'user_sessions',
  {
    /** Same id as the Redis session and the access token's `sessionId`. */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => usersSchema.id, { onDelete: 'cascade' }),
    deviceId: varchar('device_id', { length: 128 }),
    deviceName: varchar('device_name', { length: 150 }),
    deviceType: varchar('device_type', { length: 30 }),
    ipAddress: inet('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { mode: 'date', withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Bumped on each token refresh, not on every request. */
    lastActiveAt: timestamp('last_active_at', { mode: 'date', withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp('expires_at', { mode: 'date', withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { mode: 'date', withTimezone: true }),
    revocationReason: sessionRevocationReasonEnum('revocation_reason'),
    /** x-request-id of the sign-in; client-supplied ids are up to 64 chars, not UUIDs. */
    createdRequestId: varchar('created_request_id', { length: 64 }),
  },
  table => [
    index('user_sessions_user_id_revoked_at_idx').on(table.userId, table.revokedAt),
  ]
);

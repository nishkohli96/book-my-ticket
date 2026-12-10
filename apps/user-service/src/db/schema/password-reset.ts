import {
  pgTable,
  text,
  timestamp,
  index,
  uniqueIndex
} from 'drizzle-orm/pg-core';
import { usersSchema } from './user';

/**
 * Single-use password reset tokens. Like refresh tokens, only the SHA-256
 * hash of the opaque token is stored, so a DB leak can't be used to reset
 * passwords. A new request marks the user's older unused tokens as used.
 */
export const passwordResetTokensSchema = pgTable(
  'password_reset_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => usersSchema.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { mode: 'date' }).notNull(),
    /** Null until the token is redeemed or superseded by a newer request. */
    usedAt: timestamp('used_at', { mode: 'date' }),
    createdAt: timestamp('created_at', { mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  table => [
    index('password_reset_tokens_user_id_idx').on(table.userId),
    uniqueIndex('password_reset_tokens_token_hash_unique').on(table.tokenHash),
  ]
);

import os from 'os';
import { Resolver } from 'node:dns/promises';
import { Pool } from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { ENV_CONFIG } from '@/constants';
import { winstonLogger } from '@/middleware';

const hostName = os.hostname();
const {
  user,
  host,
  password,
  db: database,
  port,
  dnsServers,
  poolSize
} = ENV_CONFIG.postgres;

/**
 * Some networks' DNS (e.g. ISP routers) can't resolve *.neon.tech. With
 * POSTGRES_DNS_SERVERS set, look the host up through those servers and
 * connect to the IP, keeping the hostname as TLS SNI - Neon routes to the
 * right endpoint by SNI. Unset (production): normal OS lookup.
 * shortcut: IP is resolved once at startup; fine for dev, restart if Neon's IP changes.
 */
async function resolveConnectionTarget() {
  if (!dnsServers) {
    return {
      host,
      ssl: true
    };
  }
  const resolver = new Resolver();
  resolver.setServers(dnsServers.split(',').map(server => server.trim()));
  const [ip] = await resolver.resolve4(host);
  return {
    host: ip,
    ssl: {
      servername: host
    }
  };
}

class PostgresDatabase {
  private pool: Pool | null = null;
  private drizzleDb: NodePgDatabase | null = null;

  get db() {
    if (!this.drizzleDb) {
      throw new Error('Postgres is not connected. Call connectPostgresDB() first.');
    }
    return this.drizzleDb;
  }

  /**
   * For Multiple instances, one database, every instance
   * has its own pool.
   * Total connections = instances × maxPoolSize
   */
  async connect() {
    if (this.drizzleDb) {
      return this.drizzleDb;
    }

    /* Kept local until the check passes, so a failed connect leaves no half-set state or leaked pool. */
    const pool = new Pool({
      user,
      password,
      database,
      port: Number(port),
      max: poolSize,
      /**
       * Fail instead of waiting forever when the pool is exhausted;
       * 10s covers a Neon cold start.
       */
      connectionTimeoutMillis: 10_000,
      /* Close connections idle this long; the pool reopens them on demand. */
      idleTimeoutMillis: 30_000,
      ...(await resolveConnectionTarget()),
    });

    try {
      const client = await pool.connect();
      try {
        await client.query('select 1');
      } finally {
        /* Returns the connection to the pool; it does not close it. */
        client.release();
      }
    } catch(error) {
      await pool.end();
      throw error;
    }

    this.pool = pool;
    this.drizzleDb = drizzle({ client: pool });
    winstonLogger.info(`[ ⚡️ ${hostName} ⚡️ ] - Connected to Postgres`);
    return this.drizzleDb;
  }

  /** Readiness check: true only if the pool can run a query right now. */
  async ping() {
    if (!this.pool) {
      return false;
    }
    try {
      await this.pool.query('select 1');
      return true;
    } catch {
      return false;
    }
  }

  async disconnect() {
    if (!this.pool) {
      return;
    }
    await this.pool.end();
    this.pool = null;
    this.drizzleDb = null;
    winstonLogger.info(
      `[ ⚡️ ${hostName} ⚡️ ] - Postgres Database connection closed successfully`
    );
  }
}

export const postgresDatabase = new PostgresDatabase();

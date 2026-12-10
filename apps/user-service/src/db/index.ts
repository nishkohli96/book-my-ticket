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
  dnsServers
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
    return { host, ssl: true as const };
  }
  const resolver = new Resolver();
  resolver.setServers(dnsServers.split(',').map(server => server.trim()));
  const [ip] = await resolver.resolve4(host);
  return { host: ip, ssl: { servername: host } };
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

  async connect() {
    if (this.pool && this.drizzleDb) {
      return this.drizzleDb;
    }

    this.pool = new Pool({
      user,
      password,
      database,
      port: Number(port),
      ...(await resolveConnectionTarget()),
    });

    const client = await this.pool.connect();
    try {
      await client.query('select 1');
      this.drizzleDb = drizzle({ client: this.pool });
      winstonLogger.info(`[ ⚡️ ${hostName} ⚡️ ] - Connected to Postgres`);
      return this.drizzleDb;
    } finally {
      client.release();
    }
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

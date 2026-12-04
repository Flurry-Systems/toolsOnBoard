import { readFileSync } from 'node:fs';
import pg from 'pg';

// Return DATE columns (start dates, expiry dates) as plain 'YYYY-MM-DD'
// strings. By default they become JavaScript Dates at local midnight, which
// can shift by a day when converted to JSON in another time zone.
const DATE_TYPE_ID = 1082;
pg.types.setTypeParser(DATE_TYPE_ID, (value) => value);

// How to connect, from the environment.
//
// On your laptop: a plain connection to the local database.
//
// When live (Lightsail managed Postgres): an encrypted (SSL) connection that
// also *checks the database's certificate* against Amazon's certificate bundle
// (DATABASE_SSL_CA = its file path). Checking matters: encryption alone
// doesn't prove we're talking to our real database and not an impostor.
export function poolConfig(env = process.env) {
  const config = { connectionString: env.DATABASE_URL };
  const caPath = env.DATABASE_SSL_CA;

  if (!caPath) {
    if (env.NODE_ENV === 'production') {
      throw new Error(
        'DATABASE_SSL_CA is missing. The live database needs an SSL connection checked against the AWS ' +
          'certificate bundle; see deploy/README.md.',
      );
    }
    return config;
  }

  // An sslmode in the address would replace the settings below (that's how
  // the pg library works), possibly switching the certificate check off.
  if (/[?&]sslmode=/i.test(env.DATABASE_URL ?? '')) {
    throw new Error('Remove "sslmode=..." from DATABASE_URL: DATABASE_SSL_CA already sets up a checked SSL connection.');
  }

  let ca;
  try {
    ca = readFileSync(caPath, 'utf8');
  } catch (err) {
    throw new Error(`Can't read the database certificate bundle at DATABASE_SSL_CA (${caPath}): ${err.message}`);
  }
  // rejectUnauthorized: refuse to connect if the certificate doesn't check out.
  return { ...config, ssl: { ca, rejectUnauthorized: true } };
}

// A pool keeps a few database connections open and reuses them,
// so each request doesn't pay the cost of connecting from scratch.
const pool = new pg.Pool(poolConfig());

export default pool;

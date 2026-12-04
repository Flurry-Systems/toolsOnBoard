// The Express app itself, without starting it on a port.
// server.js starts it for real; tests import it directly.
import express from 'express';
import cookieParser from 'cookie-parser';
import pool from './db.js';
import agencyRoutes from './routes/agency.js';
import authRoutes from './routes/auth.js';
import brandingRoutes from './routes/branding.js';
import internalRoutes from './routes/internal.js';
import packetRoutes from './routes/packet.js';
import staffRoutes from './routes/staff.js';

const app = express();

// Requests usually reach us through a proxy (Vite while developing, a load
// balancer when live), which passes on the real web address and visitor IP in
// X-Forwarded-* headers. Only believe those headers from proxies we trust:
// by default, ones on this same machine. Set TRUST_PROXY when live (see .env.example).
app.set('trust proxy', process.env.TRUST_PROXY || 'loopback');

// Before the general JSON reader: the packet routes read bigger bodies
// (a drawn signature) with their own limit.
app.use('/api/packet', packetRoutes);

app.use(express.json());
app.use(cookieParser());

app.use('/api/agency', agencyRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/branding', brandingRoutes);
app.use('/api/internal', internalRoutes);
app.use('/api/staff', staffRoutes);

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch (err) {
    // The details go to the server log, not to whoever is asking.
    console.error('Health check: database unreachable:', err.message);
    res.status(500).json({ status: 'error', database: 'unreachable' });
  }
});

// Anything that throws in a route ends up here instead of crashing the server.
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server' });
});

export default app;

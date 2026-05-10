const express = require('express');
const { Pool } = require('pg');
const axios = require('axios');
const cors = require('cors');

const app = express();
app.use(express.json());
app.use(cors());

const PORT = process.env.PORT || 3000;
const NODE_NAME = process.env.NODE_NAME || 'Node-A';
let PEER_URL = process.env.PEER_URL || 'http://localhost:3001';

const pool = new Pool({
  user: process.env.POSTGRES_USER || 'admin',
  host: process.env.POSTGRES_HOST || 'localhost',
  database: process.env.POSTGRES_DB || 'mi_base',
  password: process.env.POSTGRES_PASSWORD || 'admin123',
  port: process.env.POSTGRES_PORT || 5432,
});

// Initialize DB
async function initDB() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS accounts (
        id VARCHAR(50) PRIMARY KEY,
        balance INTEGER NOT NULL
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS transfers (
        id SERIAL PRIMARY KEY,
        from_account VARCHAR(50),
        to_account VARCHAR(50),
        amount INTEGER,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    
    // Seed data
    await client.query(`
      INSERT INTO accounts (id, balance) VALUES ('Cliente A', 100) ON CONFLICT (id) DO NOTHING;
      INSERT INTO accounts (id, balance) VALUES ('Cliente B', 100) ON CONFLICT (id) DO NOTHING;
    `);
    console.log(`${NODE_NAME} DB Initialized`);
  } catch (err) {
    console.error('DB Init Error', err);
  } finally {
    client.release();
  }
}
// wait a bit for DB to be ready
setTimeout(initDB, 5000);

app.get('/api/node-info', (req, res) => {
  res.json({ node: NODE_NAME, peer: PEER_URL });
});

app.get('/api/accounts', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM accounts ORDER BY id');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/transfers', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM transfers ORDER BY timestamp DESC LIMIT 10');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2PC Coordinator endpoint - Simulates CP Theorem strictly
app.post('/api/transfer', async (req, res) => {
  const { from, to, amount } = req.body;
  
  if (amount <= 0) return res.status(400).json({ error: "Monto debe ser mayor a 0" });

  const client = await pool.connect();
  try {
    // START 2PC - PREPARE LOCAL
    await client.query('BEGIN');
    
    const resFrom = await client.query('SELECT balance FROM accounts WHERE id = $1', [from]);
    if (resFrom.rows.length === 0 || resFrom.rows[0].balance < amount) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: "Fondos insuficientes" });
    }

    // Update local DB
    await client.query('UPDATE accounts SET balance = balance - $1 WHERE id = $2', [amount, from]);
    await client.query('UPDATE accounts SET balance = balance + $1 WHERE id = $2', [amount, to]);
    await client.query('INSERT INTO transfers (from_account, to_account, amount) VALUES ($1, $2, $3)', [from, to, amount]);

    // PREPARE PEER (Simulate Partition Check)
    try {
      console.log(`${NODE_NAME} contactando peer ${PEER_URL} para replicar...`);
      // Direct apply request to peer. If it fails, ROLLBACK locally to maintain Consistency!
      await axios.post(`${PEER_URL}/api/internal/apply-transfer`, { from, to, amount }, { timeout: 3000 });
      
      // If peer succeeded, COMMIT LOCAL
      await client.query('COMMIT');
      res.json({ message: "Transferencia exitosa. Consistencia garantizada (CP).", node: NODE_NAME });
      
    } catch (peerErr) {
      console.error(`${NODE_NAME} error de red (partición) con peer:`, peerErr.message);
      // PEER FAILED (Partition) -> ROLLBACK LOCAL! (CP Behavior: lose availability to keep consistency)
      await client.query('ROLLBACK');
      res.status(503).json({ 
        error: "SISTEMA CP - PARTICIÓN DE RED DETECTADA: No se puede alcanzar al nodo réplica. Transacción abortada para evitar inconsistencia de datos (Split-Brain).",
        details: peerErr.message
      });
    }

  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// Internal endpoint for peers to apply the transfer
app.post('/api/internal/apply-transfer', async (req, res) => {
  const { from, to, amount } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE accounts SET balance = balance - $1 WHERE id = $2', [amount, from]);
    await client.query('UPDATE accounts SET balance = balance + $1 WHERE id = $2', [amount, to]);
    await client.query('INSERT INTO transfers (from_account, to_account, amount) VALUES ($1, $2, $3)', [from, to, amount]);
    await client.query('COMMIT');
    res.json({ success: true });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// To easily break the connection for testing (Simulate Network Partition)
app.post('/api/simulate-partition', (req, res) => {
  const { enable } = req.body;
  if (enable) {
    PEER_URL = 'http://invalid-url-partition-active:3001';
  } else {
    PEER_URL = process.env.PEER_URL;
  }
  res.json({ message: `Simulación de partición ${enable ? 'ACTIVADA' : 'DESACTIVADA'}` });
});

app.listen(PORT, () => {
  console.log(`${NODE_NAME} listening on port ${PORT}`);
});

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const { Pool } = require('pg');

const root = __dirname;
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is required. Set it to a PostgreSQL connection string before starting Chatty.');
  process.exit(1);
}
const pool = new Pool({ connectionString: databaseUrl, max: Number(process.env.PGPOOL_MAX || 10) });
const clients = new Set();
const users = new Map();
const publicKey = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
pool.on('error', error => console.error('PostgreSQL pool error:', error.message));

function send(socket, value) {
  if (socket.destroyed) return;
  const data = Buffer.from(JSON.stringify(value));
  let header;
  if (data.length < 126) header = Buffer.from([0x81, data.length]);
  else if (data.length < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(data.length, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(data.length), 2); }
  socket.write(Buffer.concat([header, data]));
}
function activeUsers() {
  const active = new Map();
  for (const client of clients) if (client.userId) active.set(client.userId, users.get(client.userId) || { id: client.userId, name: client.name });
  return [...active.values()];
}
async function broadcastPresence() {
  const online = activeUsers();
  for (const client of clients) if (client.userId) {
    const result = await pool.query(
      `SELECT c.contact_id AS id, u.name
       FROM chat_contacts c JOIN chat_users u ON u.id = c.contact_id
       WHERE c.user_id = $1 ORDER BY lower(u.name), u.id`,
      [client.userId],
    );
    const saved = result.rows.map(user => ({ ...user, online: online.some(other => other.id === user.id) }));
    send(client, { type: 'presence', online: online.filter(user => user.id !== client.userId), contacts: saved });
  }
}
function conversationKey(kind, userId, targetId) {
  if (kind === 'room') return 'room:lobby';
  if (!targetId || targetId === userId) return null;
  return `dm:${[userId, targetId].sort().join(':')}`;
}
function deliverConversation(key, payload) {
  for (const client of clients) {
    if (client.userId && (key === 'room:lobby' || client.activeKey === key || (key.startsWith('dm:') && key.slice(3).split(':').includes(client.userId)))) send(client, payload);
  }
}
async function handle(socket, data) {
  if (!data || typeof data !== 'object') return;
  if (data.type === 'hello') {
    const id = String(data.id || '').slice(0, 80);
    const name = String(data.name || '').trim().replace(/\s+/g, ' ').slice(0, 32);
    if (!id || !name) { send(socket, { type: 'error', message: 'Choose a name to join.' }); return; }
    const duplicate = [...clients].some(client => client !== socket && client.userId && client.userId !== id && client.name.toLowerCase() === name.toLowerCase());
    if (duplicate) { send(socket, { type: 'name-taken', message: 'That name is already in use. Try another name.' }); return; }
    await pool.query(
      `INSERT INTO chat_users (id, name) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, updated_at = now()`,
      [id, name],
    );
    users.set(id, { id, name });
    for (const client of clients) if (client.userId === id) client.name = name;
    socket.userId = id; socket.name = name;
    send(socket, { type: 'ready', id });
    await broadcastPresence(); return;
  }
  if (!socket.userId) return;
  if (data.type === 'open') {
    const key = conversationKey(data.kind, socket.userId, String(data.targetId || ''));
    if (!key) return;
    if (data.kind === 'dm') {
      const targetId = String(data.targetId || '').slice(0, 80);
      const target = await pool.query('SELECT id FROM chat_users WHERE id = $1', [targetId]);
      if (!target.rowCount) return;
      await pool.query(
        `INSERT INTO chat_contacts (user_id, contact_id) VALUES ($1, $2), ($2, $1)
         ON CONFLICT (user_id, contact_id) DO NOTHING`,
        [socket.userId, targetId],
      );
    }
    socket.activeKey = key;
    const result = await pool.query(
      `SELECT id, sender_id AS "senderId", author, body AS text, created_at AS "createdAt"
       FROM chat_messages WHERE conversation_key = $1
       ORDER BY created_at DESC, id DESC LIMIT 500`,
      [key],
    );
    send(socket, { type: 'history', key, messages: result.rows.reverse() });
    if (data.kind === 'dm') await broadcastPresence();
    return;
  }
  if (data.type === 'send') {
    const text = String(data.text || '').trim().slice(0, 2000);
    const kind = data.kind === 'dm' ? 'dm' : 'room';
    const targetId = String(data.targetId || '').slice(0, 80);
    const key = conversationKey(kind, socket.userId, targetId);
    if (!text || !key) return;
    if (kind === 'dm') {
      const target = await pool.query('SELECT id FROM chat_users WHERE id = $1', [targetId]);
      if (!target.rowCount) return;
      await pool.query(
        `INSERT INTO chat_contacts (user_id, contact_id) VALUES ($1, $2), ($2, $1)
         ON CONFLICT (user_id, contact_id) DO NOTHING`,
        [socket.userId, targetId],
      );
    }
    const result = await pool.query(
      `INSERT INTO chat_messages (id, conversation_key, sender_id, author, body)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, sender_id AS "senderId", author, body AS text, created_at AS "createdAt"`,
      [randomUUID(), key, socket.userId, socket.name, text],
    );
    deliverConversation(key, { type: 'message', key, message: result.rows[0] });
    if (kind === 'dm') await broadcastPresence();
  }
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
  if (pathname === '/health') {
    pool.query('SELECT 1').then(() => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ status: 'ok', database: 'connected', websocket: true }));
    }).catch(() => {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ status: 'error', database: 'unavailable' }));
    }); return;
  }
  const publicFiles = new Map([['/', 'index.html'], ['/index.html', 'index.html'], ['/client.js', 'client.js'], ['/styles.css', 'styles.css']]);
  const relativeFile = publicFiles.get(pathname);
  if (!relativeFile) { res.writeHead(404); res.end('Not found'); return; }
  fs.readFile(path.join(root, relativeFile), (err, body) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' }[path.extname(relativeFile)];
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body);
  });
});

server.on('upgrade', (req, socket) => {
  if (new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname !== '/ws' || !req.headers['sec-websocket-key']) { socket.destroy(); return; }
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + publicKey).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  clients.add(socket); socket.buffer = Buffer.alloc(0); socket.queue = Promise.resolve();
  socket.on('data', chunk => parseFrames(socket, chunk));
  socket.on('close', () => { clients.delete(socket); broadcastPresence().catch(error => console.error('Presence update failed:', error.message)); });
  socket.on('error', () => clients.delete(socket));
});

function parseFrames(socket, chunk) {
  socket.buffer = Buffer.concat([socket.buffer || Buffer.alloc(0), chunk]);
  while (socket.buffer.length >= 2) {
    const first = socket.buffer[0], second = socket.buffer[1], opcode = first & 15, masked = (second & 128) !== 0;
    let length = second & 127, offset = 2;
    if (length === 126) { if (socket.buffer.length < 4) return; length = socket.buffer.readUInt16BE(2); offset = 4; }
    else if (length === 127) { if (socket.buffer.length < 10) return; const size = socket.buffer.readBigUInt64BE(2); if (size > 65536n) { socket.destroy(); return; } length = Number(size); offset = 10; }
    if (!masked) { socket.destroy(); return; }
    if (socket.buffer.length < offset + 4 + length) return;
    const mask = socket.buffer.subarray(offset, offset + 4); offset += 4;
    const payload = Buffer.from(socket.buffer.subarray(offset, offset + length)); socket.buffer = socket.buffer.subarray(offset + length);
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    if (opcode === 8) { socket.end(); return; }
    if (opcode === 9) { socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); continue; }
    if (opcode !== 1) continue;
    socket.queue = socket.queue.then(() => handle(socket, JSON.parse(payload.toString('utf8')))).catch(error => {
      console.error('Chat message handling failed:', error.message);
      send(socket, { type: 'server-error', message: 'Chat storage is temporarily unavailable.' });
    });
  }
}

async function start() {
  await pool.query(fs.readFileSync(path.join(root, 'schema.sql'), 'utf8'));
  server.listen(port, host, () => {
    console.log(`Chatty is running locally at http://localhost:${port}`);
    if (host === '0.0.0.0') {
      const addresses = Object.values(os.networkInterfaces()).flat().filter(item => item && item.family === 'IPv4' && !item.internal).map(item => item.address);
      for (const address of [...new Set(addresses)]) console.log(`LAN: http://${address}:${port}`);
    }
  });
}
start().catch(async error => { console.error('Chatty could not connect to PostgreSQL:', error.message); await pool.end(); process.exit(1); });

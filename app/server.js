const express = require('express');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const { Pool } = require('pg');
const { createClient } = require('redis');
const Minio = require('minio');

const app = express();
app.use(express.json());

const SERVER_ROLE = process.env.SERVER_ROLE || 'PRIMARY';
const WORKER_ID = os.hostname();
const VARNISH_NODES = (process.env.VARNISH_NODES || '').split(',').filter(Boolean);

// 1. Redis (Tier 2 Cache, Shared Session, & Dynamic Shard Metadata)
const redis = createClient({ url: process.env.REDIS_URL || 'redis://p_redis:6379' });
redis.on('error', (err) => console.error('Redis Error:', err.message));
redis.connect().catch(() => {});

// 2. Pool Koneksi 4 Shard PostgreSQL (Shard 4 diaktifkan/dimatikan secara dinamis)
const createPool = (host) => {
  const pool = new Pool({
    host, port: 5432, user: 'postgres', password: 'postgrespassword',
    database: 'newsdb', max: 10, connectionTimeoutMillis: 2000
  });
  pool.on('error', () => {}); // Mencegah crash saat shard 4 dimatikan pada scale-in
  return pool;
};

const shardPools = {
  1: { id: 1, host: process.env.PG_SHARD_1 || 'p_pg_shard_1', pool: createPool(process.env.PG_SHARD_1 || 'p_pg_shard_1') },
  2: { id: 2, host: process.env.PG_SHARD_2 || 'p_pg_shard_2', pool: createPool(process.env.PG_SHARD_2 || 'p_pg_shard_2') },
  3: { id: 3, host: process.env.PG_SHARD_3 || 'p_pg_shard_3', pool: createPool(process.env.PG_SHARD_3 || 'p_pg_shard_3') },
  4: { id: 4, host: process.env.PG_SHARD_4 || 'p_pg_shard_4', pool: createPool(process.env.PG_SHARD_4 || 'p_pg_shard_4') }
};

async function getActiveShardCount() {
  try {
    const val = await redis.get('cluster:active_shards');
    const n = parseInt(val, 10);
    if (n >= 2 && n <= 4) return n;
  } catch (_) {}
  return 3;
}

function resolveShardNumber(rawId, activeCount) {
  let num = parseInt(rawId, 10);
  if (Number.isNaN(num)) {
    num = [...String(rawId)].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  }
  return (Math.abs(num) % activeCount) || activeCount;
}

async function getShardForId(rawId) {
  const activeCount = await getActiveShardCount();
  const sNum = resolveShardNumber(rawId, activeCount);
  return {
    ...shardPools[sNum],
    activeCount,
    label: `SHARD-${sNum} (id % ${activeCount} == ${sNum === activeCount ? 0 : sNum})`
  };
}

// 3. Object Storage S3 (SeaweedFS / MinIO API)
const minioClient = new Minio.Client({
  endPoint: process.env.MINIO_HOST || 'p_minio',
  port: 9000, useSSL: false, accessKey: 'minioadmin', secretKey: 'minioadmin'
});
const BUCKET = 'news-media';

const SAMPLE_BANNER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="170" viewBox="0 0 900 170">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="#0f172a"/><stop offset="100%" stop-color="#0284c7"/>
  </linearGradient></defs>
  <rect width="900" height="170" rx="14" fill="url(#g)"/>
  <rect x="28" y="24" width="175" height="28" rx="14" fill="#dc2626"/>
  <text x="115" y="43" fill="#ffffff" font-family="Segoe UI,sans-serif" font-size="12" font-weight="bold" text-anchor="middle">BREAKING NEWS CDN</text>
  <text x="28" y="96" fill="#ffffff" font-family="Segoe UI,sans-serif" font-size="26" font-weight="bold">Portal Berita Nasional — CDN Multi-Varnish + S3</text>
  <text x="28" y="132" fill="#bae6fd" font-family="Segoe UI,sans-serif" font-size="14">Origin: SeaweedFS S3 (p_minio) | Edge Cache: Varnish 7.4 (TTL 60s, Grace 1 Jam)</text>
</svg>`;

async function initData() {
  if (SERVER_ROLE !== 'PRIMARY') return;
  try {
    await redis.setNX('cluster:active_shards', '3');
    for (const id of [1, 2, 3]) {
      const sNum = resolveShardNumber(id, 3);
      await shardPools[sNum].pool.query(
        `INSERT INTO news (id, title, content, image_url)
         VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
        [id, `Breaking News #${id}: Portal Berita Nasional`, `Konten artikel awal tersimpan di Shard ${sNum}.`, '/api/media/banner-breaking.svg']
      );
    }
    const exists = await minioClient.bucketExists(BUCKET);
    if (!exists) await minioClient.makeBucket(BUCKET);
    await minioClient.putObject(BUCKET, 'banner-breaking.svg', Buffer.from(SAMPLE_BANNER_SVG, 'utf8'));
    console.log(`[${WORKER_ID}] Inisialisasi 3 Shards & CDN Banner berhasil.`);
  } catch (_) {
    setTimeout(initData, 3000);
  }
}
setTimeout(initData, 2500);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > -1) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  });
  return out;
}

app.get('/health', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ status: 'ok', server: SERVER_ROLE, worker_id: WORKER_ID });
});

// =========================================================
// SOAL 1: STATELESS AUTHENTICATION (REDIS SESSION STORE)
// =========================================================
app.post('/api/login', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { username } = req.body || {};
  const uname = (username || 'pembaca1').trim();
  const role = uname === 'wartawan1' ? 'Wartawan' : 'Pembaca';
  const token = crypto.randomBytes(16).toString('hex');
  const sessionData = {
    username: uname,
    display_name: role === 'Wartawan' ? 'Wartawan Redaksi 1' : 'Pembaca Nasional 1',
    role,
    login_node: WORKER_ID,
    login_at: new Date().toISOString()
  };
  await redis.setEx(`session:${token}`, 3600, JSON.stringify(sessionData));
  res.setHeader('Set-Cookie', `session_token=${token}; Path=/; SameSite=Lax; Max-Age=3600`);
  res.json({ authenticated: true, token, ...sessionData, current_node: WORKER_ID, session_store: 'Redis (p_redis)' });
});

app.get('/api/me', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const cookies = parseCookies(req);
  const token = cookies.session_token || req.headers['x-session-token'];
  if (!token) return res.status(401).json({ authenticated: false, error: 'Belum login' });
  const raw = await redis.get(`session:${token}`);
  if (!raw) return res.status(401).json({ authenticated: false, error: 'Sesi tidak ditemukan di Redis' });
  const sessionData = JSON.parse(raw);
  res.set('X-App-Node', WORKER_ID);
  res.json({ authenticated: true, ...sessionData, current_node: WORKER_ID, server: SERVER_ROLE, session_store: 'Redis (p_redis)' });
});

app.post('/api/logout', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const cookies = parseCookies(req);
  if (cookies.session_token) await redis.del(`session:${cookies.session_token}`).catch(() => {});
  res.setHeader('Set-Cookie', 'session_token=; Path=/; Max-Age=0');
  res.json({ status: 'logged_out' });
});

// =========================================================
// SOAL 2 & 3: BERITA CDN & CPU STRESS AUTOSCALING
// =========================================================
app.get('/api/news/:id', async (req, res) => {
  const { id } = req.params;
  const shard = await getShardForId(id);

  res.set('X-Server-Role', SERVER_ROLE);
  res.set('X-App-Node', WORKER_ID);
  res.set('X-DB-Shard', shard.label);

  if (req.query.stress === '1') {
    res.set('Cache-Control', 'no-store');
    crypto.pbkdf2Sync('uas-cc-autoscale', 'salt-k5', 18000, 32, 'sha256');
    return res.json({ status: 'stressed', id, handled_by: WORKER_ID, shard: shard.label });
  }

  const cacheKey = `news:${id}`;
  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      res.set('X-App-Cache', 'REDIS-HIT');
      return res.json(JSON.parse(cached));
    }
  } catch (_) {}

  await sleep(60 + Math.floor(Math.random() * 40));

  let payload;
  const numericId = parseInt(id, 10);
  try {
    if (!Number.isNaN(numericId)) {
      const result = await shard.pool.query('SELECT * FROM news WHERE id = $1', [numericId]);
      if (result.rows.length > 0) {
        payload = { ...result.rows[0], shard: shard.label, server: SERVER_ROLE, node: WORKER_ID };
      }
    }
  } catch (err) {
    console.error('DB Error:', err.message);
  }

  if (!payload) {
    payload = {
      id, title: `Breaking News #${id}: Simulasi Multi-Tier Caching`,
      content: `Konten berita diambil dari ${shard.label}.`,
      image_url: '/api/media/banner-breaking.svg',
      shard: shard.label, server: SERVER_ROLE, node: WORKER_ID, db_time: new Date().toISOString()
    };
  }

  await redis.setEx(cacheKey, 120, JSON.stringify(payload)).catch(() => {});
  res.set('X-App-Cache', `REDIS-MISS (${shard.label})`);
  res.json(payload);
});

app.post('/api/news/:id/publish', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = parseInt(req.params.id, 10);
  const { title, content } = req.body || {};
  const shard = await getShardForId(id);

  try {
    await shard.pool.query(
      `INSERT INTO news (id, title, content, image_url, updated_at)
       VALUES ($1, $2, $3, '/api/media/banner-breaking.svg', NOW())
       ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, content = EXCLUDED.content, updated_at = NOW()`,
      [id, title || `Update Breaking News #${id}`, content || 'Berita diperbarui oleh Redaksi.']
    );
    await redis.del(`news:${id}`).catch(() => {});

    const purgeResults = await Promise.all(
      VARNISH_NODES.map((baseUrl) =>
        fetch(`${baseUrl}/api/news/${id}`, { method: 'PURGE' })
          .then((r) => `${baseUrl}: ${r.status}`)
          .catch((e) => `${baseUrl}: ERR (${e.message})`)
      )
    );
    res.json({ status: 'published', id, handled_by: WORKER_ID, shard: shard.label, purged: purgeResults });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================
// SOAL 2: OBJECT STORAGE S3 + CDN MEDIA
// =========================================================
app.post('/api/media/:filename', express.raw({ type: '*/*', limit: '5mb' }), async (req, res) => {
  try {
    const exists = await minioClient.bucketExists(BUCKET);
    if (!exists) await minioClient.makeBucket(BUCKET);
    await minioClient.putObject(BUCKET, req.params.filename, req.body);
    res.json({ status: 'uploaded', file: req.params.filename, storage: process.env.MINIO_HOST, handled_by: WORKER_ID });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/media/:filename', async (req, res) => {
  try {
    await sleep(80); // Simulasi origin storage latency 80ms agar beda CDN MISS vs HIT kontras
    const fname = req.params.filename;
    const stream = await minioClient.getObject(BUCKET, fname);
    if (fname.endsWith('.svg')) res.set('Content-Type', 'image/svg+xml');
    else if (fname.endsWith('.png')) res.set('Content-Type', 'image/png');
    else if (fname.endsWith('.jpg') || fname.endsWith('.jpeg')) res.set('Content-Type', 'image/jpeg');
    else res.set('Content-Type', 'text/plain; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=60');
    res.set('X-Storage-Node', process.env.MINIO_HOST || 'p_minio');
    res.set('X-App-Node', WORKER_ID);
    stream.pipe(res);
  } catch (_) {
    res.status(404).json({ error: 'Media tidak ditemukan di Object Storage S3' });
  }
});

// =========================================================
// SOAL 4: DYNAMIC AUTO-SHARDING (STATUS, BULK, REBALANCE/DRAIN)
// =========================================================
app.get('/api/shards/status', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const activeCount = await getActiveShardCount();
  const details = [];
  let totalRows = 0;

  for (let i = 1; i <= 4; i++) {
    try {
      const r = await shardPools[i].pool.query('SELECT id FROM news ORDER BY id ASC');
      const ids = r.rows.map((x) => x.id);
      if (i <= activeCount) totalRows += ids.length;
      details.push({
        shard: i,
        host: shardPools[i].host,
        active_in_ring: i <= activeCount,
        container_status: 'UP',
        rows: ids.length,
        ids
      });
    } catch (_) {
      details.push({
        shard: i,
        host: shardPools[i].host,
        active_in_ring: i <= activeCount,
        container_status: 'STOPPED',
        rows: 0,
        ids: []
      });
    }
  }

  res.json({
    active_shards: activeCount,
    total_rows: totalRows,
    avg_per_shard: Number((totalRows / activeCount).toFixed(2)),
    handled_by: WORKER_ID,
    shards: details
  });
});

app.post('/api/shards/bulk-insert', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const count = Math.min(Math.max(parseInt(req.body?.count || 9, 10), 1), 30);
  const activeCount = await getActiveShardCount();

  let maxId = 0;
  for (let i = 1; i <= activeCount; i++) {
    const r = await shardPools[i].pool.query('SELECT COALESCE(MAX(id), 0) AS m FROM news');
    maxId = Math.max(maxId, parseInt(r.rows[0].m, 10));
  }

  const inserted = [];
  for (let k = 1; k <= count; k++) {
    const newId = maxId + k;
    const sNum = resolveShardNumber(newId, activeCount);
    await shardPools[sNum].pool.query(
      `INSERT INTO news (id, title, content, image_url, updated_at)
       VALUES ($1, $2, $3, '/api/media/banner-breaking.svg', NOW()) ON CONFLICT (id) DO NOTHING`,
      [newId, `Breaking News #${newId}: Lonjakan Berita Nasional`, `Artikel #${newId} ditulis saat ${activeCount} shard aktif.`]
    );
    inserted.push({ id: newId, shard: sNum });
  }
  res.json({ status: 'inserted', count: inserted.length, active_shards: activeCount, inserted });
});

app.post('/api/shards/bulk-delete', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const count = Math.min(Math.max(parseInt(req.body?.count || 6, 10), 1), 30);
  const activeCount = await getActiveShardCount();

  const allEntries = [];
  for (let i = 1; i <= activeCount; i++) {
    const r = await shardPools[i].pool.query('SELECT id FROM news');
    r.rows.forEach((row) => allEntries.push({ id: row.id, shard: i }));
  }
  allEntries.sort((a, b) => b.id - a.id); // Hapus dari ID terbesar agar ID 1..3 tetap ada

  const toDelete = allEntries.slice(0, count);
  for (const item of toDelete) {
    await shardPools[item.shard].pool.query('DELETE FROM news WHERE id = $1', [item.id]);
    await redis.del(`news:${item.id}`).catch(() => {});
  }
  res.json({ status: 'deleted', count: toDelete.length, remaining: allEntries.length - toDelete.length });
});

app.post('/api/shards/rebalance', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const target = parseInt(req.body?.target, 10);
  if (target < 2 || target > 4) return res.status(400).json({ error: 'Target shard harus 2..4' });

  const oldCount = await getActiveShardCount();
  const scanLimit = Math.max(oldCount, target);

  try {
    // Pastikan tabel news tersedia di shard target (jika baru pertama kali nyala)
    for (let i = 1; i <= target; i++) {
      await shardPools[i].pool.query(`
        CREATE TABLE IF NOT EXISTS news (
          id INT PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL,
          image_url TEXT, updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
    }

    // 1. Kumpulkan seluruh data dari semua shard yang sedang menyala
    const rowMap = new Map();
    for (let i = 1; i <= scanLimit; i++) {
      try {
        const r = await shardPools[i].pool.query('SELECT id, title, content, image_url, updated_at FROM news');
        for (const row of r.rows) rowMap.set(row.id, { ...row, fromShard: i });
      } catch (_) {}
    }

    // 2. Pindahkan (rebalance / drain) setiap baris ke partisi baru sesuai (id % target)
    let moved = 0;
    const dist = {};
    for (let i = 1; i <= target; i++) dist[`shard_${i}`] = 0;

    for (const [id, row] of rowMap.entries()) {
      const destShard = resolveShardNumber(id, target);
      dist[`shard_${destShard}`]++;
      if (row.fromShard !== destShard) {
        await shardPools[destShard].pool.query(
          `INSERT INTO news (id, title, content, image_url, updated_at)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, content=EXCLUDED.content, updated_at=EXCLUDED.updated_at`,
          [row.id, row.title, row.content, row.image_url, row.updated_at]
        );
        await shardPools[row.fromShard].pool.query('DELETE FROM news WHERE id = $1', [id]);
        moved++;
      }
    }

    // 3. Perbarui konfigurasi jumlah shard aktif di Redis
    await redis.set('cluster:active_shards', String(target));

    res.json({
      status: target > oldCount ? 'scaled_out_and_rebalanced' : 'drained_and_scaled_in',
      old_shards: oldCount,
      new_shards: target,
      total_rows_preserved: rowMap.size,
      rows_migrated: moved,
      distribution: dist
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Antarmuka Web Portal Berita
app.get('/', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(5000, () => console.log(`[${SERVER_ROLE}] Worker ${WORKER_ID} aktif di port 5000`));
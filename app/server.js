const express = require('express');
const crypto = require('crypto');
const { Pool } = require('pg');
const { createClient } = require('redis');
const Minio = require('minio');

const app = express();
app.use(express.json());

const SERVER_ROLE = process.env.SERVER_ROLE || 'PRIMARY';
const APP_NODE = process.env.APP_NODE || 'api_node';
const VARNISH_NODES = (process.env.VARNISH_NODES || '').split(',').filter(Boolean);

// 1. Koneksi Redis (Tier 2 Cache & Shared Session)
const redis = createClient({ url: process.env.REDIS_URL || 'redis://p_redis:6379' });
redis.on('error', (err) => console.error('Redis Error:', err.message));
redis.connect().catch(() => {});

// 2. Pool Koneksi 3 Shard PostgreSQL
const createPool = (host) => new Pool({
  host,
  port: 5432,
  user: 'postgres',
  password: 'postgrespassword',
  database: 'newsdb',
  max: 10
});

const shards = {
  1: { name: 'SHARD-1 (id%3==1)', pool: createPool(process.env.PG_SHARD_1) },
  2: { name: 'SHARD-2 (id%3==2)', pool: createPool(process.env.PG_SHARD_2) },
  0: { name: 'SHARD-3 (id%3==0)', pool: createPool(process.env.PG_SHARD_3) }
};

function getShard(rawId) {
  let num = parseInt(rawId, 10);
  if (Number.isNaN(num)) {
    num = [...String(rawId)].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  }
  const key = Math.abs(num) % 3;
  return shards[key];
}

// 3. Koneksi MinIO (Object Storage File Layer)
const minioClient = new Minio.Client({
  endPoint: process.env.MINIO_HOST || 'p_minio',
  port: 9000,
  useSSL: false,
  accessKey: 'minioadmin',
  secretKey: 'minioadmin'
});
const BUCKET = 'news-media';

async function initData() {
  if (SERVER_ROLE !== 'PRIMARY') return;
  try {
    // Seed 1 artikel awal di masing-masing shard (ID 1 -> Shard 1, ID 2 -> Shard 2, ID 3 -> Shard 3)
    for (const id of [1, 2, 3]) {
      const shard = getShard(id);
      await shard.pool.query(
        `INSERT INTO news (id, title, content, image_url)
         VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
        [
          id,
          `Breaking News #${id}: Simulasi Multi-Tier & Sharding`,
          `Konten berita nasional tersimpan di ${shard.name}.`,
          `/api/media/berita-${id}.txt`
        ]
      );
    }
    const exists = await minioClient.bucketExists(BUCKET);
    if (!exists) await minioClient.makeBucket(BUCKET);
    console.log(`[${APP_NODE}] Seed 3 Shards & Bucket MinIO berhasil.`);
  } catch (err) {
    console.error(`[${APP_NODE}] Retry init dalam 3 detik:`, err.message);
    setTimeout(initData, 3000);
  }
}
setTimeout(initData, 3000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Healthcheck untuk Varnish Probe
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', server: SERVER_ROLE, node: APP_NODE });
});

// Login Stateless (Session disimpan di Redis)
app.post('/api/login', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { username } = req.body || {};
  const role = username === 'wartawan1' ? 'Wartawan' : 'Pembaca';
  const token = crypto.randomBytes(12).toString('hex');
  try {
    await redis.setEx(`session:${token}`, 3600, JSON.stringify({ username: username || 'pembaca1', role }));
  } catch (_) {}
  res.json({ status: 'authenticated', role, token, handled_by: APP_NODE, server: SERVER_ROLE });
});

// Baca Berita (Cache-Aside Redis -> Fallback Shard PostgreSQL)
app.get('/api/news/:id', async (req, res) => {
  const { id } = req.params;
  const cacheKey = `news:${id}`;
  const shard = getShard(id);

  res.set('X-Server-Role', SERVER_ROLE);
  res.set('X-App-Node', APP_NODE);
  res.set('X-DB-Shard', shard.name);

  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      res.set('X-App-Cache', 'REDIS-HIT');
      return res.json(JSON.parse(cached));
    }
  } catch (_) {}

  // Simulasi delay database 50-100ms sesuai ketentuan proyek
  await sleep(50 + Math.floor(Math.random() * 50));

  let payload;
  const numericId = parseInt(id, 10);
  try {
    if (!Number.isNaN(numericId)) {
      const result = await shard.pool.query('SELECT * FROM news WHERE id = $1', [numericId]);
      if (result.rows.length > 0) {
        payload = { ...result.rows[0], shard: shard.name, server: SERVER_ROLE, node: APP_NODE };
      }
    }
  } catch (err) {
    console.error('DB Error:', err.message);
  }

  if (!payload) {
    payload = {
      id,
      title: `Breaking News #${id}: Simulasi Multi-Tier Caching`,
      content: `Konten berita diambil dari ${shard.name}.`,
      shard: shard.name,
      server: SERVER_ROLE,
      node: APP_NODE,
      db_time: new Date().toISOString()
    };
  }

  try {
    await redis.setEx(cacheKey, 120, JSON.stringify(payload));
  } catch (_) {}

  res.set('X-App-Cache', `REDIS-MISS (${shard.name})`);
  res.json(payload);
});

// Publish Berita & Broadcast HTTP PURGE ke semua node Varnish
app.post('/api/news/:id/publish', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = parseInt(req.params.id, 10);
  const { title, content } = req.body || {};
  const shard = getShard(id);

  try {
    await shard.pool.query(
      `INSERT INTO news (id, title, content, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, content = EXCLUDED.content, updated_at = NOW()`,
      [id, title || `Update Breaking News #${id}`, content || 'Berita diperbarui oleh Redaksi.']
    );
    await redis.del(`news:${id}`).catch(() => {});

    // Kirim HTTP PURGE ke semua replika Varnish
    const purgeResults = await Promise.all(
      VARNISH_NODES.map((baseUrl) =>
        fetch(`${baseUrl}/api/news/${id}`, { method: 'PURGE' })
          .then((r) => `${baseUrl}: ${r.status}`)
          .catch((e) => `${baseUrl}: ERR (${e.message})`)
      )
    );

    res.json({ status: 'published', id, shard: shard.name, purged: purgeResults });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Upload & Ambil Aset Media dari MinIO
app.post('/api/media/:filename', express.raw({ type: '*/*', limit: '5mb' }), async (req, res) => {
  try {
    const exists = await minioClient.bucketExists(BUCKET);
    if (!exists) await minioClient.makeBucket(BUCKET);
    await minioClient.putObject(BUCKET, req.params.filename, req.body);
    res.json({ status: 'uploaded', file: req.params.filename, storage: process.env.MINIO_HOST });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/media/:filename', async (req, res) => {
  try {
    const stream = await minioClient.getObject(BUCKET, req.params.filename);
    res.set('X-Storage-Node', process.env.MINIO_HOST);
    stream.pipe(res);
  } catch (err) {
    res.status(404).json({ error: 'Media tidak ditemukan di MinIO' });
  }
});

app.listen(5000, () => console.log(`[${SERVER_ROLE}] ${APP_NODE} berjalan di port 5000`));
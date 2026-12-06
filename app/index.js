const express = require('express');
const path = require('path');
const { createClient } = require('redis');
const { Pool } = require('pg');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const redisClient = createClient({ url: process.env.REDIS_URL || 'redis://redis:6379' });
const pgPool = new Pool({ connectionString: process.env.DATABASE_URL });

redisClient.on('error', (err) => console.error('Redis Error:', err));
redisClient.connect();

// Daftar akun demo Dual-Aktor untuk Halaman Login Portal
const DEMO_USERS = {
    pembaca1: { password: 'pembaca123', name: 'Pembaca Nasional 1', role: 'Pembaca' },
    wartawan1: { password: 'wartawan123', name: 'Wartawan Redaksi 1', role: 'Wartawan' }
};

// Endpoint Login (tanpa cache)
app.post('/api/login', (req, res) => {
    const { username, password } = req.body || {};
    const user = DEMO_USERS[username];

    if (!user || user.password !== password) {
        return res.status(401).json({ message: 'Username atau password salah.' });
    }

    res.set('Cache-Control', 'no-store');
    return res.json({
        ok: true,
        user: { username, name: user.name, role: user.role }
    });
});

const simulateDbDelay = () => {
    const ms = Math.floor(Math.random() * 51) + 50;
    return new Promise((resolve) => setTimeout(resolve, ms));
};

app.get('/api/news/:id', async (req, res) => {
    const newsId = req.params.id;
    const cacheKey = `news:${newsId}`;

    try {
        // 1. Cek Redis Cache
        const cached = await redisClient.get(cacheKey);
        if (cached) {
            const parsed = JSON.parse(cached);
            parsed.source = 'Redis Cache (Tier 2 - REDIS-HIT)';
            res.set('X-App-Cache', 'REDIS-HIT');
            return res.json(parsed);
        }

        // 2. Jika MISS, query ke PostgreSQL + simulasi delay 50-100ms
        await simulateDbDelay();
        const dbRes = await pgPool.query('SELECT NOW() AS db_time');

        const article = {
            id: newsId,
            title: `Breaking News #${newsId}: Simulasi Multi-Tier Caching`,
            content: 'Konten berita nasional diambil dari PostgreSQL Origin.',
            db_time: dbRes.rows[0].db_time,
            source: 'PostgreSQL Origin (Tier 3 - REDIS-MISS)'
        };

        // Simpan ke Redis selama 120 detik
        await redisClient.setEx(cacheKey, 120, JSON.stringify(article));

        res.set('X-App-Cache', 'REDIS-MISS (PostgreSQL)');
        return res.json(article);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

app.listen(5000, () => console.log('Mock News API + Portal Berita berjalan di port 5000'));
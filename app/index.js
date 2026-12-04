const express = require('express');
const { createClient } = require('redis');
const { Pool } = require('pg');

const app = express();
const redisClient = createClient({ url: process.env.REDIS_URL || 'redis://redis:6379' });
const pgPool = new Pool({ connectionString: process.env.DATABASE_URL });

redisClient.on('error', (err) => console.error('Redis Error:', err));
redisClient.connect();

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
            res.set('X-App-Cache', 'REDIS-HIT');
            return res.json(JSON.parse(cached));
        }

        // 2. Jika MISS, query ke PostgreSQL + simulasi delay 50-100ms
        await simulateDbDelay();
        const dbRes = await pgPool.query('SELECT NOW() AS db_time');

        const article = {
            id: newsId,
            title: `Breaking News #${newsId}: Simulasi Multi-Tier Caching`,
            content: 'Konten berita nasional diambil dari PostgreSQL Origin.',
            db_time: dbRes.rows[0].db_time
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

app.listen(5000, () => console.log('Mock News API + PostgreSQL berjalan di port 5000'));
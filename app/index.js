const express = require('express');
const { createClient } = require('redis');

const app = express();
const redisClient = createClient({ url: process.env.REDIS_URL || 'redis://redis:6379' });

redisClient.on('error', (err) => console.error('Redis Error:', err));
redisClient.connect();

// Simulasi delay database 50-100ms sesuai ketentuan tugas
const simulateDbDelay = () => {
    const ms = Math.floor(Math.random() * 51) + 50;
    return new Promise((resolve) => setTimeout(resolve, ms));
};

app.get('/api/news/:id', async (req, res) => {
    const newsId = req.params.id;
    const cacheKey = `news:${newsId}`;

    try {
        // 1. Cek Redis Cache dulu
        const cached = await redisClient.get(cacheKey);
        if (cached) {
            res.set('X-App-Cache', 'REDIS-HIT');
            return res.json(JSON.parse(cached));
        }

        // 2. Jika MISS, simulasi ambil dari Database (delay 50-100ms)
        await simulateDbDelay();
        const article = {
            id: newsId,
            title: `Breaking News #${newsId}: Simulasi Multi-Tier Caching`,
            content: 'Konten berita nasional dengan trafik tinggi.',
            generated_at: new Date().toISOString()
        };

        // Simpan ke Redis selama 120 detik
        await redisClient.setEx(cacheKey, 120, JSON.stringify(article));

        res.set('X-App-Cache', 'REDIS-MISS');
        return res.json(article);
    } catch (err) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

app.listen(5000, () => console.log('Mock News API berjalan di port 5000'));
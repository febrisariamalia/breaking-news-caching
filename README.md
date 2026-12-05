# Multi-Tier Edge Caching System (Kelompok 5)

Simulasi infrastruktur *Cloud Computing* untuk studi kasus **Portal Berita Nasional (Breaking News)** menggunakan arsitektur *Multi-Tier Caching* berbasis Docker.

## Arsitektur & Komponen Container (Resource Limit: 0.25 CPU, 256M RAM)
1. **Varnish Cache (`varnish_cache`)** — Front-end Edge Cache (Port `8080`)
2. **Nginx (`nginx_origin_proxy`)** — Reverse Proxy & Rate Limiter pelindung origin (HTTP 429)
3. **Node.js Mock API (`news_mock_api`)** — Backend API berita dengan simulasi *delay* database 50–100ms
4. **Redis (`redis_cache`)** — Application Data Cache (LRU)
5. **PostgreSQL (`postgres_db`)** — Database Origin (terisolasi di `db_net`)
6. **Prometheus (`prometheus`)** — Pengumpul metrik monitoring (Port `9090`)
7. **Grafana (`grafana`)** — Dashboard visualisasi metrik (Port `3000`)

## Isolasi Jaringan Docker
- `frontend_net`: Varnish $\leftrightarrow$ Nginx
- `backend_net`: Nginx $\leftrightarrow$ Mock API $\leftrightarrow$ Redis $\leftrightarrow$ Prometheus/Grafana
- `db_net`: Mock API $\leftrightarrow$ PostgreSQL (terisolasi dari publik)

## Cara Menjalankan
```bash
git clone [https://github.com/febrisariamalia/breaking-news-caching.git](https://github.com/febrisariamalia/breaking-news-caching.git)
cd breaking-news-caching
docker compose up -d --build
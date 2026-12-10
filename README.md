# Multi-Tier Edge Caching System — Scalable & Full Mirror DR (Kelompok 5)

Simulasi infrastruktur *Cloud Computing* berbasis Docker untuk studi kasus **Portal Berita Nasional (Breaking News)** dengan arsitektur *Multi-Tier Edge Caching*, *Horizontal Scaling*, *Database Sharding (3 Shards)*, *S3-Compatible Object Storage*, dan *Active–Standby Full Mirroring Disaster Recovery*.

## Arsitektur & Komponen Container (Total: 24 Container)
Seluruh container inti dibatasi `0.25 CPU` dan `256M RAM` (khusus Grafana: `1.00 CPU` dan `512M RAM`):

1. **Global Failover Router (1 Container):** `global_failover_lb` (Nginx Alpine, Port publik `8080:80`).
2. **Server Utama / Active (10 Container):**
   - `p_nginx_edge` — Edge Load Balancer & Rate Limiter (HTTP 429)
   - `p_varnish_1`, `p_varnish_2` — Multi-Instance Edge HTTP Cache Tier 1 (TTL 60s, Grace 1h, PURGE)
   - `p_api_1`, `p_api_2` — Stateless Node.js Express Cluster + Shard Router (`id % 3`)
   - `p_redis` — Application Data Cache Tier 2 (LRU) & Shared Session Store
   - `p_pg_shard_1`, `p_pg_shard_2`, `p_pg_shard_3` — PostgreSQL 15 Horizontal Shards
   - `p_minio` — Object Storage S3-Compatible (SeaweedFS S3, Port internal `9000`)
3. **Server Backup / Standby Full Mirror (10 Container):**
   - Identik dengan Server Utama (`b_nginx_edge`, `b_varnish_1/2`, `b_api_1/2`, `b_redis`, `b_pg_shard_1/2/3` via *Streaming Replication*, `b_minio`).
4. **Observability Stack (3 Container):** `cadvisor`, `prometheus` (`:9090`), dan `grafana` (`:3000`).

## Isolasi 9 Jaringan Docker
- `global_edge_net`: Global Failover LB ↔ Nginx Edge Utama & Backup
- `primary_frontend_net` / `backup_frontend_net`: Nginx Edge ↔ Varnish Node 1 & 2
- `primary_backend_net` / `backup_backend_net`: Varnish ↔ API Node 1 & 2 ↔ Redis
- `primary_data_net` / `backup_data_net`: API Node ↔ 3 Shards PostgreSQL & Object Storage
- `replication_net`: Jalur replikasi Master Shards ↔ Backup Shards & Object Storage
- `monitoring_net`: cAdvisor ↔ Prometheus ↔ Grafana

## Cara Menjalankan
```bash
git clone [https://github.com/febrisariamalia/breaking-news-caching.git](https://github.com/febrisariamalia/breaking-news-caching.git)
cd breaking-news-caching
docker compose up -d --build
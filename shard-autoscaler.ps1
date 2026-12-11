$MinShards = 3
$MaxShards = 4
$ScaleOutAvg = 3.0
$ScaleInAvg  = 2.0

Write-Host "==============================================================" -ForegroundColor Yellow
Write-Host "  AUTO-SHARDING CONTROLLER PostgreSQL (Min=$MinShards, Max=$MaxShards)" -ForegroundColor Yellow
Write-Host "  Tambah Shard jika Avg > $ScaleOutAvg | Kurangi Shard jika Avg < $ScaleInAvg" -ForegroundColor Yellow
Write-Host "==============================================================" -ForegroundColor Yellow

while ($true) {
    try {
        $st = Invoke-RestMethod -Uri "http://localhost:8080/api/shards/status" -TimeoutSec 5
        $ts = Get-Date -Format "HH:mm:ss"
        $dist = ($st.shards | ForEach-Object { "S$($_.shard):$($_.rows)($($_.container_status))" }) -join " | "
        Write-Host "[$ts] Active: $($st.active_shards) Shards | Total: $($st.total_rows) | Avg: $($st.avg_per_shard) | $dist"

        if ($st.avg_per_shard -gt $ScaleOutAvg -and $st.active_shards -lt $MaxShards) {
            $next = $st.active_shards + 1
            Write-Host "[$ts] >>> KAPASITAS PENUH (Avg > $ScaleOutAvg)! AUTO-TAMBAH SHARD: $($st.active_shards) -> $next <<<" -ForegroundColor Green
            Write-Host "[$ts]     1) Menyalakan container p_pg_shard_$next..." -ForegroundColor Green
            docker start "p_pg_shard_$next" | Out-Null
            do {
                Start-Sleep -Seconds 1
                docker exec "p_pg_shard_$next" psql -U postgres -d newsdb -c "SELECT 1;" 2>$null | Out-Null
            } while ($LASTEXITCODE -ne 0)
            Start-Sleep -Seconds 1

            Write-Host "[$ts]     2) Menjalankan Auto-Rebalancing data ke $next shards..." -ForegroundColor Green
            $res = Invoke-RestMethod -Method Post -Uri "http://localhost:8080/api/shards/rebalance" `
                -ContentType "application/json" -Body (@{ target = $next } | ConvertTo-Json)
            Write-Host "[$ts]     SELESAI! $($res.rows_migrated) baris dimigrasikan, Total Utuh: $($res.total_rows_preserved) baris." -ForegroundColor Cyan
        }
        elseif ($st.avg_per_shard -lt $ScaleInAvg -and $st.active_shards -gt $MinShards) {
            $curr = $st.active_shards
            $next = $curr - 1
            Write-Host "[$ts] <<< BEBAN DATA TURUN (Avg < $ScaleInAvg)! AUTO-KURANGI SHARD: $curr -> $next >>>" -ForegroundColor Magenta
            Write-Host "[$ts]     1) Menjalankan Drain & Migrasi data keluar dari p_pg_shard_$curr..." -ForegroundColor Magenta
            $res = Invoke-RestMethod -Method Post -Uri "http://localhost:8080/api/shards/rebalance" `
                -ContentType "application/json" -Body (@{ target = $next } | ConvertTo-Json)
            Write-Host "[$ts]     2) Mematikan container p_pg_shard_$curr..." -ForegroundColor Magenta
            docker stop "p_pg_shard_$curr" | Out-Null
            Write-Host "[$ts]     SELESAI! $($res.rows_migrated) baris diamankan, Total Utuh: $($res.total_rows_preserved) baris." -ForegroundColor Cyan
        }
    } catch {
        Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Error: $($_.Exception.Message)" -ForegroundColor Red
    }
    Start-Sleep -Seconds 3
}
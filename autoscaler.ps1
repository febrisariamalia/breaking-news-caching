$MinReplicas = 2
$MaxReplicas = 5
$ScaleUpQuotaPct = 40.0     # > 40% dari batas 0.25 CPU (raw > 10%)
$ScaleDownQuotaPct = 12.0   # < 12% dari batas 0.25 CPU (raw < 3%)
$LowStreak = 0

Write-Host "===========================================================" -ForegroundColor Cyan
Write-Host "  AUTO-SCALER WORKER p_api (Min=$MinReplicas, Max=$MaxReplicas)" -ForegroundColor Cyan
Write-Host "  Scale-UP if Quota > $ScaleUpQuotaPct% | Scale-DOWN if Quota < $ScaleDownQuotaPct%" -ForegroundColor Cyan
Write-Host "===========================================================" -ForegroundColor Cyan

while ($true) {
    $lines = docker stats --no-stream --format "{{.Name}}|{{.CPUPerc}}" | Where-Object { $_ -match "p_api-\d+\|" }
    $count = ($lines | Measure-Object).Count
    if ($count -eq 0) { Start-Sleep -Seconds 3; continue }

    $sumCpu = 0.0
    foreach ($line in $lines) {
        $rawStr = ($line -split "\|")[1].Replace("%", "").Trim()
        $sumCpu += [double]::Parse($rawStr, [Globalization.CultureInfo]::InvariantCulture)
    }
    $avgRaw = $sumCpu / $count
    $avgQuota = ($avgRaw / 25.0) * 100.0
    $ts = Get-Date -Format "HH:mm:ss"

    Write-Host ("[$ts] Replicas: $count | Avg Raw CPU: {0:N2}% | Quota (0.25 CPU): {1:N1}%" -f $avgRaw, $avgQuota)

    if ($avgQuota -ge $ScaleUpQuotaPct -and $count -lt $MaxReplicas) {
        $LowStreak = 0
        $next = $count + 1
        Write-Host "[$ts] >>> BEBAN TINGGI! AUTO SCALE-UP: $count -> $next worker p_api <<<" -ForegroundColor Green
        docker compose up -d --scale p_api=$next --no-recreate | Out-Null
        Start-Sleep -Seconds 6
    } elseif ($avgQuota -le $ScaleDownQuotaPct -and $count -gt $MinReplicas) {
        $LowStreak++
        Write-Host "[$ts]     Beban rendah ($LowStreak/2 sebelum scale-down)..." -ForegroundColor DarkGray
        if ($LowStreak -ge 2) {
            $next = $count - 1
            Write-Host "[$ts] <<< BEBAN REDA! AUTO SCALE-DOWN: $count -> $next worker p_api >>>" -ForegroundColor Magenta
            docker compose up -d --scale p_api=$next --no-recreate | Out-Null
            $LowStreak = 0
            Start-Sleep -Seconds 5
        }
    } else {
        $LowStreak = 0
    }
    Start-Sleep -Seconds 3
}
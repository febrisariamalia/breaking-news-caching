vcl 4.1;

backend default {
    .host = "p_api_lb";
    .port = "5000";
    .connect_timeout = 2s;
    .first_byte_timeout = 20s;
}

sub vcl_hash {
    hash_data(req.url);
    return (lookup);
}

sub vcl_recv {
    if (req.method == "PURGE") {
        return (purge);
    }

    if (req.method != "GET" && req.method != "HEAD") {
        return (pass);
    }

    # Pakai == "/api/me" agar tidak bentrok dengan "/api/media/..."
    if (req.url == "/" || req.url == "/api/me" || req.url ~ "^/api/login" || req.url ~ "^/api/logout" || req.url ~ "^/api/shards" || req.url ~ "^/health" || req.url ~ "stress=1") {
        return (pass);
    }

    if (req.url ~ "^/api/news/" || req.url ~ "^/api/media/") {
        unset req.http.Cookie;
        return (hash);
    }

    return (pass);
}

sub vcl_backend_response {
    if (beresp.status == 200 && (bereq.url ~ "^/api/news/" || bereq.url ~ "^/api/media/")) {
        unset beresp.http.Set-Cookie;
        set beresp.ttl = 60s;
        set beresp.grace = 1h;
        return (deliver);
    }
}

sub vcl_deliver {
    set resp.http.X-Varnish-Node = server.hostname;
    set resp.http.X-CDN-Edge = "Varnish-CDN (" + server.hostname + ")";
    if (obj.hits > 0) {
        set resp.http.X-Cache = "HIT";
        set resp.http.X-Cache-Hits = obj.hits;
    } else {
        set resp.http.X-Cache = "MISS";
    }
}
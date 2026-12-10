vcl 4.1;
import directors;

backend api1 {
    .host = "p_api_1";
    .port = "5000";
    .probe = {
        .url = "/health";
        .timeout = 2s;
        .interval = 5s;
        .window = 3;
        .threshold = 2;
    }
}

backend api2 {
    .host = "p_api_2";
    .port = "5000";
    .probe = {
        .url = "/health";
        .timeout = 2s;
        .interval = 5s;
        .window = 3;
        .threshold = 2;
    }
}

sub vcl_init {
    new api_cluster = directors.round_robin();
    api_cluster.add_backend(api1);
    api_cluster.add_backend(api2);
}

sub vcl_recv {
    set req.backend_hint = api_cluster.backend();

    if (req.method == "PURGE") {
        return (purge);
    }

    if (req.method != "GET" && req.method != "HEAD") {
        return (pass);
    }

    if (req.url ~ "^/api/login" || req.url ~ "^/health") {
        return (pass);
    }

    return (hash);
}

sub vcl_backend_response {
    if (beresp.status == 200 && bereq.url ~ "^/api/news/") {
        set beresp.ttl = 60s;
        set beresp.grace = 1h;
    }
}

sub vcl_deliver {
    set resp.http.X-Varnish-Node = server.hostname;
    if (obj.hits > 0) {
        set resp.http.X-Cache = "HIT";
        set resp.http.X-Cache-Hits = obj.hits;
    } else {
        set resp.http.X-Cache = "MISS";
    }
}
CREATE ROLE replicator WITH REPLICATION PASSWORD 'replpass' LOGIN;

CREATE TABLE IF NOT EXISTS news (
    id INT PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    image_url TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
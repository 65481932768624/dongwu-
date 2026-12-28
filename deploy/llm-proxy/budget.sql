CREATE TABLE IF NOT EXISTS proxy_daily (
  day INTEGER PRIMARY KEY,
  requests INTEGER NOT NULL,
  tokens INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS proxy_ip (
  bucket TEXT PRIMARY KEY,
  stamps TEXT NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS proxy_ip_last_seen ON proxy_ip(last_seen);
CREATE TRIGGER IF NOT EXISTS proxy_ip_expire AFTER INSERT ON proxy_ip BEGIN
  DELETE FROM proxy_ip WHERE last_seen <= NEW.last_seen - 60000;
END;

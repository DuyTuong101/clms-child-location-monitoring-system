BEGIN;
CREATE TEMP TABLE saved_v6_geofences AS
  SELECT child_profile_id, center_lat, center_lon, radius_meters, result
  FROM child_geofences;
CREATE TEMP TABLE saved_v6_alerts AS
  SELECT child_profile_id, id, lat, lon, updated_at
  FROM child_open_geofence_alerts;
DROP TABLE fallback_emails;
DROP TABLE parent_second_factor_failures;
DROP TABLE parent_recovery_codes;
DROP TABLE parent_authenticators;
ALTER TABLE parent_sessions DROP COLUMN mfa;
ALTER TABLE parent_sessions DROP COLUMN metadata;
ALTER TABLE child_latest_locations DROP COLUMN after_gps_jump;
DROP TABLE notification_deliveries;
DROP TABLE watchdog_heartbeats;
DROP TABLE monitoring_warnings;
DROP TABLE alert_notifications;
DROP TABLE push_subscriptions;
DROP TABLE audit_records;
DROP TABLE child_open_geofence_alerts;
DROP TABLE child_geofences;
CREATE TABLE child_geofences (
  child_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES child_profiles (id) ON DELETE CASCADE,
  center_lat REAL NOT NULL CHECK (center_lat BETWEEN -90 AND 90),
  center_lon REAL NOT NULL CHECK (center_lon BETWEEN -180 AND 180),
  radius_meters REAL NOT NULL CHECK (radius_meters > 0 AND radius_meters <= 1.7976931348623157e308),
  result TEXT CHECK (result IN ('INSIDE', 'OUTSIDE', 'UNKNOWN'))
) STRICT;
CREATE TABLE child_open_geofence_alerts (
  child_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES child_geofences (child_profile_id) ON DELETE CASCADE,
  id TEXT UNIQUE NOT NULL,
  lat REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lon REAL NOT NULL CHECK (lon BETWEEN -180 AND 180),
  updated_at INTEGER NOT NULL
) STRICT;
INSERT INTO child_geofences SELECT * FROM saved_v6_geofences;
INSERT INTO child_open_geofence_alerts SELECT * FROM saved_v6_alerts;
PRAGMA user_version = 6;
COMMIT;

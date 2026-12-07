export const removeFallbackEmails = `
  DROP TABLE fallback_emails;
  ALTER TABLE alert_notifications DROP COLUMN pushed_at;
  ALTER TABLE monitoring_warnings DROP COLUMN pushed_at;
`;

export const removeTwoStepVerification = `
  DROP TABLE parent_second_factor_failures;
  DROP TABLE parent_recovery_codes;
  DROP TABLE parent_authenticators;
  ALTER TABLE parent_sessions DROP COLUMN mfa;
  ALTER TABLE parent_sessions DROP COLUMN metadata;
`;

export const removeWarningPositions = `
  ALTER TABLE monitoring_warnings DROP COLUMN last_lat;
  ALTER TABLE monitoring_warnings DROP COLUMN last_lon;
`;

export const removeFallbackEmails = `
  DROP TABLE fallback_emails;
`;

export const removeTwoStepVerification = `
  DROP TABLE parent_second_factor_failures;
  DROP TABLE parent_recovery_codes;
  DROP TABLE parent_authenticators;
  ALTER TABLE parent_sessions DROP COLUMN mfa;
  ALTER TABLE parent_sessions DROP COLUMN metadata;
`;

import { existsSync } from 'node:fs';
import { prepareLocalEnv } from './local-env.js';

if (process.argv.length > 2) {
  console.error('Usage: npm run demo:prepare-env');
  process.exitCode = 1;
} else {
  const existed = existsSync('.env');
  const filled = prepareLocalEnv('.env.example', '.env');
  console.log(
    existed ? 'Kept backend/.env.' : 'Created backend/.env from .env.example.',
  );
  console.log(
    filled.length > 0
      ? `Filled: ${filled.join(', ')}.`
      : 'Every local value was already set; nothing changed.',
  );
  console.log(
    'Email stays off until you set CLMS_SMTP_URL, CLMS_EMAIL_FROM and CLMS_WEBSITE_URL yourself. Restart the API and the watchdog after any change.',
  );
}

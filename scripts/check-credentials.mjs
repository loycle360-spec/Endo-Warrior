// Reports which credentials are configured on this machine. Prints set / missing only, never values.
import { existsSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

// Load .env if present (simple KEY=VALUE lines; values are never printed).
if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const env = process.env;
const set = (k) => Boolean(env[k] && env[k].trim());
let missing = 0;
const report = (label, ok, note = '') => {
  if (!ok) missing += 1;
  console.log(`${ok ? 'set    ' : 'MISSING'}  ${label}${note ? `  (${note})` : ''}`);
};

console.log('GitHub');
let gitOk = false;
try {
  execSync('git config --get credential.helper', { stdio: 'ignore' });
  gitOk = true;
} catch {
  gitOk = existsSync(`${process.env.HOME}/.git-credentials`) || set('GH_TOKEN');
}
report('git push credentials', gitOk, 'credential helper, ~/.git-credentials, or GH_TOKEN');

console.log('\nExpo / EAS');
report('EXPO_TOKEN', set('EXPO_TOKEN'), 'needed for non-interactive eas build/update');
report('mobile/app.json projectId', /"projectId"/.test(existsSync('mobile/app.json') ? readFileSync('mobile/app.json', 'utf8') : ''), 'run eas init once');

console.log('\nAPI server');
report('ALLOWED_ORIGINS', set('ALLOWED_ORIGINS'));
report('APP_URL', set('APP_URL'));
report('DB_PATH', set('DB_PATH'), 'defaults to ./data if unset');

console.log('\nEmail (only if EMAIL_PROVIDER=smtp)');
if (env.EMAIL_PROVIDER === 'smtp') {
  for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM']) report(k, set(k));
} else {
  console.log(`skipped  EMAIL_PROVIDER is "${env.EMAIL_PROVIDER || 'unset'}"`);
}

console.log('\nSMS (only if SMS_PROVIDER=twilio)');
if (env.SMS_PROVIDER === 'twilio') {
  report('TWILIO_ACCOUNT_SID', set('TWILIO_ACCOUNT_SID'));
  report('TWILIO_AUTH_TOKEN', set('TWILIO_AUTH_TOKEN'));
  report('TWILIO_FROM or TWILIO_MESSAGING_SERVICE_SID', set('TWILIO_FROM') || set('TWILIO_MESSAGING_SERVICE_SID'));
} else {
  console.log(`skipped  SMS_PROVIDER is "${env.SMS_PROVIDER || 'unset'}"`);
}

console.log('\nMobile bundle');
report('EW_API_URL', set('EW_API_URL'), 'must be https for release builds');
if (set('EW_API_URL') && !env.EW_API_URL.startsWith('https://')) console.log('warning  EW_API_URL is not https');
report('EW_APP_ORIGIN', set('EW_APP_ORIGIN'), 'must be in ALLOWED_ORIGINS');

console.log(`\n${missing === 0 ? 'All required credentials for this check are set.' : `${missing} item(s) still missing. See docs/CREDENTIALS.md.`}`);

import { openDb } from './db.js';
import { createApp } from './app.js';
import { createDelivery } from './delivery.js';

const port = Number(process.env.PORT || 4000);
const delivery = createDelivery({
  email: process.env.EMAIL_PROVIDER || 'none', // smtp | console | none
  smtp: {
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT,
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.MAIL_FROM,
  },
  sms: process.env.SMS_PROVIDER || 'none', // twilio | console | none
  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID,
    authToken: process.env.TWILIO_AUTH_TOKEN,
    from: process.env.TWILIO_FROM,
    messagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID,
  },
});
const app = createApp(openDb(), { delivery, appUrl: process.env.APP_URL });
app.listen(port, () => console.log(`Endo-Warrior API listening on http://localhost:${port}`));

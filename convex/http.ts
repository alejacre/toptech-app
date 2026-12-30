import { httpRouter } from 'convex/server';
import { auth } from './auth';
import { handle as handleResendWebhook } from './resendWebhook';

const http = httpRouter();

auth.addHttpRoutes(http);

// Resend delivery events (opens, clicks, bounces, complaints), svix-signed.
http.route({ path: '/resend/webhook', method: 'POST', handler: handleResendWebhook });

export default http;

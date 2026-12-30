import { convexAuth, getAuthUserId, type ConvexAuthConfig } from '@convex-dev/auth/server';
import { Password } from '@convex-dev/auth/providers/Password';
import Google, { type GoogleProfile } from '@auth/core/providers/google';
import { ConvexError } from 'convex/values';
import { AUTH_ERROR_CODES } from './lib/authErrors';
import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { internal } from './_generated/api';
import { EMAIL_COLORS } from '../src/emails/constants';
import { resolveLocale, type Locale } from '../src/i18n/locales';
import { emailDocument, emailHeading, emailParagraph } from './lib/email/document';
import { describeDelivery, sendEmail } from './lib/email/delivery';
import { TRANSACTIONAL_FROM_EMAIL, resendApiKey } from './lib/email/env';
import { escapeHtml } from './lib/html';
import { completePendingSignup, linkOrCreateUserForNewAccount, profileFillUpdates } from './lib/authUserLink';
import { AppleAccounts, AppleNative } from './lib/appleNative';
import { GoogleOneTap } from './lib/googleOneTap';
import { emailVerifiedClaim } from './lib/emailVerifiedClaim';
import { isLinkedInAuthEnabled, LINKEDIN_PROVIDER_ID, linkedinProvider } from './lib/linkedinProvider';
import { withInvalidCredentialsCode } from './lib/authCredentials';
import { authRedirect } from './lib/authRedirect';

type AuthEmailLocale = Locale;
type AuthEmailCopy = { subject: string; heading: string; body: string; footer: string };

const AUTH_EMAIL_COPY: Record<AuthEmailLocale, { verify: AuthEmailCopy; reset: AuthEmailCopy }> = {
  es: {
    verify: {
      subject: 'Verifica tu email — TŌPTĒCH',
      heading: 'Verifica tu email',
      body: 'Usa este código para completar tu registro en TŌPTĒCH:',
      footer: 'Si no has creado una cuenta en TŌPTĒCH, ignora este email.',
    },
    reset: {
      subject: 'Recupera tu contraseña — TŌPTĒCH',
      heading: 'Recupera tu contraseña',
      body: 'Usa este código para restablecer tu contraseña en TŌPTĒCH:',
      footer: 'Si no has solicitado restablecer tu contraseña, ignora este email.',
    },
  },
  en: {
    verify: {
      subject: 'Verify your email — TŌPTĒCH',
      heading: 'Verify your email',
      body: 'Use this code to complete your TŌPTĒCH sign-up:',
      footer: 'If you did not create a TŌPTĒCH account, ignore this email.',
    },
    reset: {
      subject: 'Reset your password — TŌPTĒCH',
      heading: 'Reset your password',
      body: 'Use this code to reset your TŌPTĒCH password:',
      footer: 'If you did not request a password reset, ignore this email.',
    },
  },
  fr: {
    verify: {
      subject: 'Vérifie ton email — TŌPTĒCH',
      heading: 'Vérifie ton email',
      body: 'Utilise ce code pour finaliser ton inscription sur TŌPTĒCH :',
      footer: "Si tu n'as pas créé de compte TŌPTĒCH, ignore cet email.",
    },
    reset: {
      subject: 'Réinitialise ton mot de passe — TŌPTĒCH',
      heading: 'Réinitialise ton mot de passe',
      body: 'Utilise ce code pour réinitialiser ton mot de passe TŌPTĒCH :',
      footer: "Si tu n'as pas demandé de réinitialisation, ignore cet email.",
    },
  },
  it: {
    verify: {
      subject: 'Verifica la tua email — TŌPTĒCH',
      heading: 'Verifica la tua email',
      body: 'Usa questo codice per completare la registrazione su TŌPTĒCH:',
      footer: 'Se non hai creato un account TŌPTĒCH, ignora questa email.',
    },
    reset: {
      subject: 'Recupera la tua password — TŌPTĒCH',
      heading: 'Recupera la tua password',
      body: 'Usa questo codice per reimpostare la tua password TŌPTĒCH:',
      footer: 'Se non hai richiesto di reimpostare la password, ignora questa email.',
    },
  },
};

/**
 * The client passes `redirectTo: '?locale=<xx>'` with the sign-in params;
 * Convex Auth folds it into the `url` it hands to `sendVerificationRequest`.
 * That is the only channel through which the locale reaches this callback.
 */
export function authEmailLocaleFromUrl(url: string | undefined): AuthEmailLocale {
  try {
    return resolveLocale(url ? new URL(url).searchParams.get('locale') : null, 'es');
  } catch {
    return 'es';
  }
}

/** Thrown (and matched by the auth form) when an inbox exceeds its auth email budget. */
export const AUTH_EMAIL_RATE_LIMITED = AUTH_ERROR_CODES.authEmailRateLimited;

type AuthEmailCtx = {
  runMutation: (
    ref: typeof internal.authEmailThrottle.consume,
    args: { email: string; kind: 'verify' | 'reset' },
  ) => Promise<boolean>;
};

/** Spends one unit of the inbox's hourly budget, or refuses. */
async function spendAuthEmailBudget(ctx: AuthEmailCtx, kind: 'verify' | 'reset', email: string): Promise<void> {
  const allowed = await ctx.runMutation(internal.authEmailThrottle.consume, { email, kind });
  if (!allowed) throw new ConvexError(AUTH_EMAIL_RATE_LIMITED);
}

/**
 * Sends a verification or reset code, after spending one unit of the inbox's
 * hourly budget (`authEmailThrottle.consume`), so nobody can mail-bomb an
 * address or burn the Resend quota from this endpoint.
 */
export async function sendAuthCodeEmail(
  ctx: AuthEmailCtx,
  kind: 'verify' | 'reset',
  to: string,
  code: string,
  url?: string,
): Promise<void> {
  await spendAuthEmailBudget(ctx, kind, to);
  const locale = authEmailLocaleFromUrl(url);
  const copy = AUTH_EMAIL_COPY[locale][kind];
  const result = await sendEmail({
    apiKey: resendApiKey(),
    message: {
      from: TRANSACTIONAL_FROM_EMAIL,
      to,
      subject: copy.subject,
      html: authCodeEmailHtml(locale, copy, code),
      text: [copy.heading, copy.body, code, copy.footer].join('\n\n'),
    },
  });
  // Convex Auth shows the failure and the user asks for a new code.
  if (result.status !== 'sent') throw new Error(describeDelivery('Auth email', result));
}

/** The code email: heading, one line, the code in a tinted box, and why it can be ignored. */
export function authCodeEmailHtml(locale: AuthEmailLocale, copy: AuthEmailCopy, code: string): string {
  const codeBox = `<div style="background:${EMAIL_COLORS.accentLight};border-radius:12px;padding:24px;text-align:center;margin:0 0 24px;"><span style="font-size:32px;font-weight:700;letter-spacing:4px;">${escapeHtml(code)}</span></div>`;
  return emailDocument({
    lang: locale,
    bodyHtml: [
      emailHeading(copy.heading),
      emailParagraph(escapeHtml(copy.body), { margin: '0 0 24px', muted: true }),
      codeBox,
      emailParagraph(escapeHtml(copy.footer), { margin: '0', size: 13, muted: true }),
    ].join(''),
  });
}

function generateSixDigitCode(): string {
  const randomBuffer = new Uint32Array(1);
  crypto.getRandomValues(randomBuffer);
  const code = 100000 + (randomBuffer[0] % 900000);
  return String(code);
}

const PASSWORD_PROVIDER_ID = 'password';

/** Email + password sign-in; a wrong email or password throws INVALID_CREDENTIALS. */
export const passwordProvider = withInvalidCredentialsCode(
  Password({
    id: PASSWORD_PROVIDER_ID,
    verify: {
      id: 'verification-code',
      type: 'email',
      name: 'Verification Code',
      generateVerificationToken: generateSixDigitCode,
      // Convex Auth passes the action ctx as a second argument its types omit.
      sendVerificationRequest: async ({ identifier, token, url }, ctx?: unknown) => {
        await sendAuthCodeEmail(ctx as AuthEmailCtx, 'verify', identifier, token, url);
      },
    },
    reset: {
      id: 'reset-code',
      type: 'email',
      name: 'Reset Code',
      generateVerificationToken: generateSixDigitCode,
      // Convex Auth passes the action ctx as a second argument its types omit.
      sendVerificationRequest: async ({ identifier, token, url }, ctx?: unknown) => {
        await sendAuthCodeEmail(ctx as AuthEmailCtx, 'reset', identifier, token, url);
      },
    },
  }),
  spendAuthEmailBudget,
);

/**
 * Profile for the Google redirect flow. The default `@auth/core` mapping drops
 * `email_verified`, so every Google address would count as proven; only a
 * boolean `true` claim does, as in One Tap.
 */
export function googleProfile(profile: GoogleProfile) {
  return {
    id: profile.sub,
    name: profile.name,
    email: profile.email,
    image: profile.picture,
    emailVerified: emailVerifiedClaim(profile.email_verified),
  };
}

type CreateOrUpdateUser = NonNullable<NonNullable<ConvexAuthConfig['callbacks']>['createOrUpdateUser']>;

/** Convex Auth `createOrUpdateUser` callback: links or creates the `users` row. */
export const createOrUpdateAuthUser: CreateOrUpdateUser = async (ctx, args) => {
  const { existingUserId, profile, type } = args;
  const db = ctx.db as MutationCtx['db'];

  // Inbox ownership is proven by a consumed verification token or by a
  // provider profile that says so (Google or LinkedIn `email_verified`, One Tap,
  // native Apple).
  // `credentials` (Password) sign-ups run this callback before the OTP,
  // so they must not be trusted to claim live accounts.
  const emailVerified = type === 'verification' || profile.emailVerified === true;

  // Server-side launch gate: the button flag only hides the button.
  if (args.provider.id === LINKEDIN_PROVIDER_ID && !isLinkedInAuthEnabled()) {
    throw new ConvexError(AUTH_ERROR_CODES.linkedinAuthDisabled);
  }

  // Sign-in to an already linked account: fill missing profile fields only
  // (see `profileFillUpdates`).
  if (existingUserId) {
    const current = await db.get(existingUserId as Id<'users'>);
    if (current) {
      const updates = profileFillUpdates(current, profile, args.provider.id);
      if (Object.keys(updates).length > 0) await db.patch(current._id, updates);
      // The OTP of a password sign-up lands here: the sign-up is now complete.
      if (emailVerified) await completePendingSignup({ db }, current);
    }
    return existingUserId;
  }

  // A first sign-in needs a verified inbox. Otherwise an unverified identity
  // could claim an admin-seeded or legacy row (they have no auth account
  // yet) or leave a pending row for the real owner to link into later. Only
  // a Password sign-up may go on unverified: it gets no session until its
  // OTP is consumed. Every other provider, One Tap and any future
  // credentials provider included, must bring a verified address.
  if (args.provider.id !== PASSWORD_PROVIDER_ID && !emailVerified) {
    throw new ConvexError(AUTH_ERROR_CODES.oauthEmailNotVerified);
  }

  return await linkOrCreateUserForNewAccount(
    { db },
    {
      email: typeof profile.email === 'string' ? profile.email : undefined,
      name: typeof profile.name === 'string' ? profile.name : undefined,
      image: typeof profile.image === 'string' ? profile.image : undefined,
      emailVerified,
    },
  );
};

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Google({ profile: googleProfile }),
    GoogleOneTap,
    // Native iOS Sign in with Apple; `AppleAccounts` only holds the `apple`
    // account rows it signs in through and never authorizes on its own.
    AppleNative,
    AppleAccounts,
    // Unregistered while the server gate is off, so sign-in fails before the
    // visitor is sent to LinkedIn with a missing client id.
    ...(isLinkedInAuthEnabled() ? [linkedinProvider] : []),
    passwordProvider,
  ],
  callbacks: { createOrUpdateUser: createOrUpdateAuthUser, redirect: authRedirect },
});

export { getAuthUserId };

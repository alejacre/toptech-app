import type { ReactNode } from 'react';
import {
  Google,
  Meta,
  Microsoft,
  Netflix,
  Salesforce,
  AmazonWebServicesDark,
  AmazonWebServicesLight,
  IBM,
  LinkedIn,
  UberDark,
  UberLight,
  Spotify,
  Airbnb,
  Adobe,
  Slack,
  GitHubDark,
  Stripe,
  Shopify,
  Discord,
  YouTube,
  WhatsApp,
  Telegram,
  Zoom,
  XDark,
  TikTokDark,
  TravelPerkDark,
  Infojobs,
  Facebook,
  Reddit,
  Dropbox,
  MercadoLibre,
  DisneyPlus,
  Pinterest,
  Snapchat,
  Twitch,
  Atlassian,
  PayPal,
  SoundCloudDark,
  Instagram,
} from '@ridemountainpig/svgl-react';
import { AmazonLogo, AppleLogo } from '@/lib/icons/company-logos';

const SIZE = 'size-8';

const LOGO_MAP: Record<string, ReactNode> = {
  amazon: <AmazonLogo className={SIZE} />,
  apple: <AppleLogo className={`${SIZE} fill-foreground`} />,
  aws: (
    <>
      <AmazonWebServicesLight className={`${SIZE} dark:hidden`} />
      <AmazonWebServicesDark className={`${SIZE} hidden dark:block`} />
    </>
  ),
  google: <Google className={SIZE} />,
  meta: <Meta className={SIZE} />,
  microsoft: <Microsoft className={SIZE} />,
  netflix: <Netflix className={SIZE} />,
  salesforce: <Salesforce className={SIZE} />,
  ibm: <IBM className={SIZE} />,
  linkedin: <LinkedIn className={SIZE} />,
  // svgl's *Dark marks are the white versions for dark backgrounds; swap by theme
  uber: (
    <>
      <UberLight className={`${SIZE} dark:hidden`} />
      <UberDark className={`${SIZE} hidden dark:block`} />
    </>
  ),
  spotify: <Spotify className={SIZE} />,
  airbnb: <Airbnb className={SIZE} />,
  adobe: <Adobe className={SIZE} />,
  slack: <Slack className={SIZE} />,
  github: <GitHubDark className={SIZE} />,
  stripe: <Stripe className={SIZE} />,
  shopify: <Shopify className={SIZE} />,
  discord: <Discord className={SIZE} />,
  youtube: <YouTube className={SIZE} />,
  whatsapp: <WhatsApp className={SIZE} />,
  telegram: <Telegram className={SIZE} />,
  zoom: <Zoom className={SIZE} />,
  twitter: <XDark className={SIZE} />,
  tiktok: <TikTokDark className={SIZE} />,
  travelperk: <TravelPerkDark className={SIZE} />,
  infojobs: <Infojobs className={SIZE} />,
  facebook: <Facebook className={SIZE} />,
  reddit: <Reddit className={SIZE} />,
  dropbox: <Dropbox className={SIZE} />,
  mercadolibre: <MercadoLibre className={SIZE} />,
  disney: <DisneyPlus className={SIZE} />,
  pinterest: <Pinterest className={SIZE} />,
  snapchat: <Snapchat className={SIZE} />,
  twitch: <Twitch className={SIZE} />,
  atlassian: <Atlassian className={SIZE} />,
  paypal: <PayPal className={SIZE} />,
  soundcloud: <SoundCloudDark className={SIZE} />,
  instagram: <Instagram className={SIZE} />,
};

export function getCompanyLogo(company: string): ReactNode | null {
  const key = company.toLowerCase();
  for (const [name, logo] of Object.entries(LOGO_MAP)) {
    if (key.includes(name)) return logo;
  }
  return null;
}

// Fallback initials for companies without a brand logo: accent and neutral
// tones of the identity (never white on teal), so a list stays calm.
const AVATAR_COLORS = [
  'bg-accent text-accent-foreground',
  'bg-accent/20 text-accent-link',
  'bg-foreground text-background',
  'bg-muted text-foreground',
  'bg-accent/10 text-accent-link',
  'bg-secondary text-secondary-foreground',
];

export function getAvatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

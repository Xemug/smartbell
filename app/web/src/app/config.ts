// Deployment config for the shell. The live WhatsApp number comes from the api (support.ts), so it
// changes without a deploy; this is only the fallback until that answers. VITE_WHATSAPP_NUMBER
// overrides it at build time.
// wa.me takes digits only, and a blank build arg arrives as an empty string.
export const whatsappNumber =
  import.meta.env.VITE_WHATSAPP_NUMBER?.replace(/\D/g, '') || '523334056398';

// The T&C page has no URL yet; until VITE_TERMS_URL is set, sign-up shows the words unlinked.
export const termsUrl = import.meta.env.VITE_TERMS_URL || '';

// RevenueCat's public web key (docs/hosting.md): the test one on staging, the live one in production.
// Until it is set nobody can pay by card, and the plans open WhatsApp.
export const revenueCatWebKey = import.meta.env.VITE_REVENUECAT_WEB_KEY || '';

// The booking page the live app's paywall opens ("Agenda un demo").
export const demoUrl = 'https://calendar.app.google/VjaGk2H8YDHUiyzSA';

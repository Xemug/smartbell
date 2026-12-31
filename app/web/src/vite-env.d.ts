/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  /** Hosted builds: Google map tiles with this browser key. Unset: OpenStreetMap's tiles (dev). */
  readonly VITE_GOOGLE_MAPS_API_KEY?: string;
  /** Hosted builds: "true" sends address lookups through the API (Google). Unset: Nominatim. */
  readonly VITE_GEOCODE_VIA_API?: string;
  readonly VITE_WHATSAPP_NUMBER?: string;
  readonly VITE_TERMS_URL?: string;
  /** RevenueCat's public key for its web app. Unset: no card payments, the plans open WhatsApp. */
  readonly VITE_REVENUECAT_WEB_KEY?: string;
  /** Microsoft Clarity's project, production only. Unset: no session recordings. */
  readonly VITE_CLARITY_PROJECT_ID?: string;
  /** Mixpanel's project: staging's own, or production's. Unset: no events. */
  readonly VITE_MIXPANEL_TOKEN?: string;
  /** The commit deployed, set by scripts/deploy.sh. */
  readonly VITE_APP_VERSION?: string;
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  /** Dev only, and only with a demo- project. Defaults to http://127.0.0.1:9099. */
  readonly VITE_FIREBASE_AUTH_EMULATOR_URL?: string;
}

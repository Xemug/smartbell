import type { Offering, Package, Purchases } from '@revenuecat/purchases-js';

import { revenueCatWebKey } from '../../app/config';

/**
 * Card payments on the web: RevenueCat Billing, with Stripe behind it. This is the only file that
 * touches the SDK, and it loads it on demand: it is large, and only the purchase screens need it.
 *
 * Nothing here grants Pro. The API does, from RevenueCat's webhook; this only takes the payment and
 * reads RevenueCat's record so nobody pays twice.
 */

export type Plan = 'monthly' | 'yearly';

export interface PlanPrice {
  /** In units of the currency: 99 is $99. */
  amount: number;
  /** ISO 4217. RevenueCat picks it by where the farmer is: MXN in Mexico, USD elsewhere. */
  currency: string;
}

export type Prices = Record<Plan, PlanPrice>;

export interface Shop {
  /** Null when the offering has no web products, or couldn't be read. */
  prices: Prices | null;
  /** RevenueCat already holds Pro for this person, from here or from a store. */
  holdsPro: boolean;
  /** Where the farmer cancels or changes the card: RevenueCat's portal, or their store's. */
  manageUrl: string | null;
}

/**
 * - `paid`: RevenueCat holds Pro for them. The API may not know yet.
 * - `closed`: they closed the checkout, and RevenueCat holds nothing.
 * - `failed`: the payment didn't go through, and RevenueCat holds nothing.
 * - `unconfirmed`: it can't be told whether they paid. Never offer to pay again from here.
 * - `notStarted`: the checkout never opened.
 */
export type BuyResult = 'paid' | 'closed' | 'failed' | 'unconfirmed' | 'notStarted';

const PRO = 'Pro'; // RevenueCat's entitlement, as in the API's services/plans.py.
const OFFERING = 'default';

/** The iPhone and Android builds sell through their stores, never through this checkout. */
function inStoreApp(): boolean {
  const { Capacitor } = globalThis as {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  return Capacitor?.isNativePlatform?.() ?? false;
}

export const canPayByCard = () => revenueCatWebKey !== '' && !inStoreApp();

const loadSdk = () => import('@revenuecat/purchases-js');

/** The SDK as this person: their Firebase uid, the id the apps use, so Pro is the same everywhere. */
async function purchasesFor(uid: string): Promise<Purchases> {
  const { Purchases } = await loadSdk();
  if (!Purchases.isConfigured())
    return Purchases.configure({
      apiKey: revenueCatWebKey,
      appUserId: uid,
      flags: { collectAnalyticsEvents: false, autoCollectUTMAsMetadata: false },
    });
  const purchases = Purchases.getSharedInstance();
  // Someone else signed in on this device since.
  if (purchases.getAppUserId() !== uid) await purchases.changeUser(uid);
  return purchases;
}

/** RevenueCat's record of the person. A test purchase counts only in a build with the test key, as
 * in the API: a tester must be able to pay for real. */
async function readRecord(purchases: Purchases): Promise<Omit<Shop, 'prices'>> {
  const info = await purchases.getCustomerInfo();
  const pro = info.entitlements.active[PRO];
  return {
    holdsPro: pro !== undefined && (purchases.isSandbox() || !pro.isSandbox),
    manageUrl: info.managementURL?.startsWith('https://') ? info.managementURL : null,
  };
}

async function readOffering(purchases: Purchases): Promise<Offering | null> {
  const offerings = await purchases.getOfferings({ offeringIdentifier: OFFERING });
  return offerings.all[OFFERING] ?? null;
}

const packageFor = (offering: Offering | null, plan: Plan): Package | null =>
  (plan === 'monthly' ? offering?.monthly : offering?.annual) ?? null;

function pricesOf(offering: Offering | null): Prices | null {
  const price = (plan: Plan): PlanPrice | null => {
    const read = packageFor(offering, plan)?.product.price;
    return read ? { amount: read.amountMicros / 1_000_000, currency: read.currency } : null;
  };
  const monthly = price('monthly');
  const yearly = price('yearly');
  return monthly && yearly ? { monthly, yearly } : null;
}

/** Throws when RevenueCat can't say who this person is: without that, nothing may be sold. */
export async function openShop(uid: string): Promise<Shop> {
  const purchases = await purchasesFor(uid);
  const [record, offering] = await Promise.all([
    readRecord(purchases),
    readOffering(purchases).catch((error: unknown) => {
      console.warn('billing: could not read the prices', error);
      return null;
    }),
  ]);
  return { ...record, prices: pricesOf(offering) };
}

/** Opens RevenueCat's checkout over the page and says what came of it. Never throws. */
export async function buy(
  uid: string,
  plan: Plan,
  { email, language, termsUrl }: { email?: string; language: string; termsUrl?: string },
): Promise<BuyResult> {
  let purchases: Purchases;
  let rcPackage: Package | null;
  try {
    purchases = await purchasesFor(uid);
    // They may have paid in another tab, or in the app, since the prices were read.
    if ((await readRecord(purchases)).holdsPro) return 'paid';
    rcPackage = packageFor(await readOffering(purchases), plan);
  } catch (error) {
    console.warn('billing: could not open the checkout', error);
    return 'notStarted';
  }
  if (!rcPackage) return 'notStarted';

  try {
    await purchases.purchase({
      rcPackage,
      customerEmail: email || undefined,
      selectedLocale: language,
      defaultLocale: 'es',
      termsAndConditionsUrl: termsUrl || undefined,
      // The page says what happened, once the API has given Pro.
      skipSuccessPage: true,
    });
    return 'paid';
  } catch (error) {
    return outcomeOf(purchases, error);
  }
}

/** A checkout that ended in an error may still have charged the card, so RevenueCat is asked. */
async function outcomeOf(purchases: Purchases, error: unknown): Promise<BuyResult> {
  const { ErrorCode, PurchasesError } = await loadSdk();
  const code = error instanceof PurchasesError ? error.errorCode : null;
  if (code !== ErrorCode.UserCancelledError) console.warn('billing: the checkout failed', error);
  if (code === ErrorCode.ProductAlreadyPurchasedError) return 'paid';
  try {
    if ((await readRecord(purchases)).holdsPro) return 'paid';
  } catch {
    return 'unconfirmed';
  }
  switch (code) {
    case ErrorCode.UserCancelledError:
      return 'closed';
    // The bank or Stripe said no, or the plan can't be sold: nothing was charged.
    case ErrorCode.StoreProblemError:
    case ErrorCode.PurchaseNotAllowedError:
    case ErrorCode.PurchaseInvalidError:
    case ErrorCode.ProductNotAvailableForPurchaseError:
    case ErrorCode.InvalidEmailError:
    case ErrorCode.IneligibleError:
    case ErrorCode.ConfigurationError:
      return 'failed';
    default:
      return 'unconfirmed';
  }
}

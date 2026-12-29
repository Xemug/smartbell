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
 * - `closed`: they closed the checkout, and RevenueCat still held nothing a while later.
 * - `failed`: RevenueCat said the payment didn't go through, and holds nothing.
 * - `unconfirmed`: it can't be told whether they paid. Never offer to pay again from here.
 * - `notStarted`: the checkout never opened.
 */
export type BuyResult = 'paid' | 'closed' | 'failed' | 'unconfirmed' | 'notStarted';

/** Tests shorten them. */
export const settling = {
  /** A payment sent just before the checkout ended takes a few seconds to reach RevenueCat. */
  wait: 10_000,
  every: 2000,
  /** How long the SDK may take to answer once its checkout has gone from the page. */
  answer: 10_000,
};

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
  const prices = pricesOf(offering);
  if (offering && !prices)
    console.warn(`billing: the offering "${OFFERING}" lacks a monthly or yearly web product`);
  return { ...record, prices };
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Asks RevenueCat until it holds Pro or `settling.wait` is over. Null when the last try got no
 * answer. */
async function settle(purchases: Purchases): Promise<boolean | null> {
  const until = Date.now() + settling.wait;
  for (;;) {
    let holdsPro: boolean | null = null;
    try {
      ({ holdsPro } = await readRecord(purchases));
    } catch (error) {
      console.warn('billing: could not read the record', error);
    }
    if (holdsPro || Date.now() >= until) return holdsPro;
    await pause(settling.every);
  }
}

/** Where the SDK draws its checkout: it takes the element with this id, and empties it to close. */
function checkoutRoot(): HTMLElement {
  const root = document.createElement('div');
  root.id = 'rcb-ui-root';
  root.className = 'rcb-ui-root';
  document.body.append(root);
  return root;
}

/** Resolves when the checkout has been gone for `settling.answer`. After a payment the SDK closes it,
 * reads the customer once more and, if that read fails, never answers. */
async function abandoned(root: HTMLElement, over: () => boolean): Promise<void> {
  let drawn = false;
  let goneAt: number | null = null;
  while (!over()) {
    if (root.childElementCount > 0) {
      drawn = true;
      goneAt = null;
    } else if (drawn) {
      goneAt ??= Date.now();
      if (Date.now() - goneAt >= settling.answer) return;
    }
    await pause(Math.min(500, settling.answer));
  }
}

/** Opens RevenueCat's checkout over the page and says what came of it. Never throws. */
export async function buy(
  uid: string,
  plan: Plan,
  {
    email,
    language,
    termsUrl,
    onOpen,
    onChecking,
  }: {
    email?: string;
    language: string;
    termsUrl?: string;
    /** The checkout is about to open: from here on they may pay. */
    onOpen?: () => void;
    /** The checkout ended without a clear yes, and RevenueCat is being asked. */
    onChecking?: () => void;
  },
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
  if (!rcPackage) {
    console.warn(`billing: the offering "${OFFERING}" has no ${plan} web product`);
    return 'notStarted';
  }

  onOpen?.();
  const root = checkoutRoot();
  let over = false;
  try {
    const answer = await Promise.race([
      purchases
        .purchase({
          rcPackage,
          customerEmail: email || undefined,
          selectedLocale: language,
          defaultLocale: 'es',
          termsAndConditionsUrl: termsUrl || undefined,
          // The page says what happened, once the API has given Pro.
          skipSuccessPage: true,
        })
        .then(
          () => 'paid' as const,
          (error: unknown) => ({ error }),
        ),
      abandoned(root, () => over).then(() => ({ error: new Error('the SDK never answered') })),
    ]);
    if (answer === 'paid') return 'paid';
    onChecking?.();
    return await outcomeOf(purchases, answer.error);
  } finally {
    over = true;
    root.remove();
  }
}

/** A checkout that ended in an error, or was closed while the bank was still answering, may have
 * charged the card. So RevenueCat is asked, for a while, before saying anything. */
async function outcomeOf(purchases: Purchases, error: unknown): Promise<BuyResult> {
  const { ErrorCode, PurchasesError } = await loadSdk();
  const code = error instanceof PurchasesError ? error.errorCode : null;
  if (code !== ErrorCode.UserCancelledError) console.warn('billing: the checkout failed', error);
  if (code === ErrorCode.ProductAlreadyPurchasedError) return 'paid';
  const holdsPro = await settle(purchases);
  if (holdsPro) return 'paid';
  if (holdsPro === null) return 'unconfirmed';
  switch (code) {
    // Closing is all this says: the SDK sends it even while a payment is being processed.
    case ErrorCode.UserCancelledError:
      return 'closed';
    // PaymentPending, despite its name, is what the SDK sends when RevenueCat reports the charge as
    // failed. A card refused inside Stripe's form stays in the form and never gets here. The others
    // mean the payment couldn't be set up.
    case ErrorCode.PaymentPendingError:
    case ErrorCode.StoreProblemError:
    case ErrorCode.PurchaseNotAllowedError:
    case ErrorCode.PurchaseInvalidError:
    case ErrorCode.ProductNotAvailableForPurchaseError:
    case ErrorCode.InvalidCredentialsError:
    case ErrorCode.InvalidEmailError:
    case ErrorCode.IneligibleError:
    case ErrorCode.ConfigurationError:
      return 'failed';
    default:
      return 'unconfirmed';
  }
}

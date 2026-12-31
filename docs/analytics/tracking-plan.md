# Tracking plan for the new app

What the new web app will send to Mixpanel, and what you will be able to see there.

**Status: approved by the founder on 2026-12-31.** The app is built to it, and sends nothing until part 5 is done.
Nothing was changed in Mixpanel.
Numbers were read on 2026-12-31. They are counts only, with no personal data.

## In short

- The new app sends **32 events**: 23 keep the old app's names, 9 are new.
- You get **five reports**: onboarding, a shorter onboarding, paywall to purchase, activation, and weekly retention.
- Old and new can be compared from **"Signup start"** onwards. In July to September, **268 people opened the old
  app's sign-up and 37 finished it (14%)**. That is the number to beat.
- Each person is followed by their account id. Email, name and phone are never sent.

## Three decisions

**1. Count visitors before they sign in: yes** (founder, 2026-12-31).
- The "registrar cómo uso la app" switch belongs to an account, so on a new phone the app doesn't know the answer until
  the person signs in. Clarity waits for it. Mixpanel won't, or we would never see who opens sign-up and leaves.
- A new visitor is counted with a random number, with no account and no name. As soon as they sign in, their account's
  answer decides. A device whose last answer was "off" sends nothing at all.

**2. Send the size of the herd, as a range: yes** (founder, 2026-12-31).
- **The question doesn't change.** The farmer still types an exact number, such as 95, and our database keeps it.
- Just before telling Mixpanel, the app turns the number into its range and sends only `80-150`. Mixpanel never gets the
  exact number.
- Ranges: 1–19, 20–49, 50–79, 80–150, more than 150. They can be changed later, but events already sent keep the old ones.
- It tells you whether ranches of your target size (80 to 150 cows) finish and pay more than small ones.

**3. Keep the approximate city: yes** (founder, 2026-12-31).
- Mixpanel works it out from the internet connection and [doesn't store the address](https://docs.mixpanel.com/docs/tracking-best-practices/geolocation).

**The privacy notice:** all three are in the two Drive drafts, Spanish and English, since 2026-12-31. The line about 2 is
a suggestion, for the founder and the lawyer to accept.

## 1. What the old app tracks today

In the last 90 days (2 October to 30 December) the old app's project got **247 events from 55 people**. In July to
September, with ads running, it got **4,800 events from 812 people**. The tables below cover all 247.

- "Reports" is how many of your 17 saved funnels use the event, from the research of 2026-12-30. I reopened two of the
  three current funnels and their steps match.
- Numbers this small show whether something is used. They are not reliable percentages.

### Onboarding and sign-up

| Event | What the farmer was doing | 90 days | Jul–Sep | Reports |
|---|---|---|---|---|
| `$ae_first_open` ("First App Open") | Opening the app for the first time | 15 | 406 | 17 |
| `Onboarding > Slides start` | Seeing the welcome slides | 42 | 574 | 12 |
| `Onboarding > Slides finish` | Leaving the slides | 19 | 327 | 12 |
| `Signup start` | Opening the sign-up form | 19 | 440 | 17 |
| `User > Sign Up General` | Creating an account, any way | 2 | 44 | 3 |
| `User > Sign Up Google` | Creating it with Google | 1 | 37 | 2 |
| `User > Sign Up Apple` | Creating it with Apple | 1 | 0 | 2 |
| `User > Sign Up Regular` | Creating it with an email | 0 | 7 | 2 |
| `Login` | Signing in again | 5 | 217 | 0 |
| `Welcome >  Herd size` | Being asked about the herd | 2 | 143 | 5 |
| `Welcome >  Herd size captured` | Saving those answers | 1 | 74 | 5 |
| `Insights > Insight 1 loaded` | Seeing "Tus números" | 1 | 69 | 5 |
| `Insights > Insight 1 finished` | Going on from there | 1 | 81 | 5 |
| `Create cow onboarding > start` | Opening the first-cow form | 1 | 66 | 5 |
| `Create cow onboarding > end` | Saving the first cow | 0 | 14 | 5 |
| `Create cow onboarding > skipped` | Skipping the first cow | 1 | 14 | 0 |
| `Cow compare > loaded` | Comparing that cow with the herd | 0 | 14 | 5 |
| `Cow compare > finished` | Going on from there | 0 | 14 | 5 |
| `Onboarding > Goals` | Choosing a goal (an older version) | 1 | 9 | 9, all old |

### Paywall

| Event | What the farmer was doing | 90 days | Jul–Sep | Reports |
|---|---|---|---|---|
| `onboarding_paywall_loaded` ("Paywall loaded") | Seeing the offer | 2 | 44 | 8, plus one chart |
| `Schedule call membership onboarding` ("Call scheduled") | Asking for a call | 0 | 5 | 8 |
| `call scheduled` | Probably the same moment, under a second name | 0 | 5 | 0 found |
| `View > Annual Membership` | Looking at the yearly plan | 1 | 16 | 0 |
| `View > Monthly Membership` | Looking at the monthly plan | 0 | 8 | 0 |

No event says that someone **paid**.

### Daily use

No saved funnel uses these.

| Event | What the farmer was doing | 90 days | Jul–Sep |
|---|---|---|---|
| `Viewed > Milk Logs` | Opening the milk records | 14 | 283 |
| `Viewed > Animal list` | Opening the list of animals | 6 | 75 |
| `Viewed > Task list` | Opening the tasks | 2 | 39 |
| `Action > Milk Price update` | Changing the price of milk | 3 | 9 |
| `Action > Milking cows change log` | Changing how many cows are milked | 2 | 17 |
| `Action > Task creation start` | Starting a new task | 1 | 1 |
| `View > Task creation start: form` | Seeing the new-task form | 1 | 6 |
| `Action > Task creation end` | Saving the task | 0 | 2 |
| `Create animal > Cow form extended` | Opening the long animal form | 1 | 17 |
| `Action > Invite user start` | Starting an invitation | 1 | 8 |
| `Viewed > My profile` | Opening their profile | 1 | 69 |
| `View > Cow profile` | Opening one cow | 2 | 13 |
| `View > Cow logs` | Opening a cow's history | 1 | 1 |
| `View > Cow Nutrition logs` | Opening its feeding history | 2 | 2 |
| `View > Cow Genealogy logs` | Opening its family tree | 1 | 8 |

### Sent by the tools, not by the app's code

| Event | What it is | 90 days |
|---|---|---|
| `$ae_session` | One visit to the old app | 37 |
| `$ae_updated` | The old app was updated | 13 |
| `$campaign_received` | OneSignal: a message arrived | 36 |
| `$app_open` | OneSignal: the app was opened from a push | 3 |
| `$campaign_open` | OneSignal: a message was opened | 1 |
| `Push Unsubscribed` | OneSignal: someone turned pushes off | 4 |

OneSignal also sends `$campaign_delivery`, which Mixpanel hides and leaves out of the 247.

### Two problems the new app must not repeat

- **Part of the history belongs to nobody.** The old app says who the person is at sign-up but not at log-in.
- **Email reaches Mixpanel.** 138 of the 247 events have the `email` property filled in. The new app won't send it.

## 2. From the old app to the new one

"Keep" means exactly the same name, so old and new can sit in one report.

| Old event | In the new app | Decision |
|---|---|---|
| `$ae_first_open` | Doesn't exist on the web: only the phone app can send it | Drop |
| `Onboarding > Slides start` | The welcome screen, `/bienvenida`. One screen, no slides | Keep |
| `Onboarding > Slides finish` | No slides to finish | Drop |
| `Signup start` | Sign-up, `/registro` | Keep |
| `User > Sign Up General`, `Google`, `Apple`, `Regular` | Account created | Keep all four |
| `Login` | An existing account signs in | Keep |
| `Welcome >  Herd size` | "Cuéntanos de tu rancho", `/tu-rancho` | Keep |
| `Welcome >  Herd size captured` | Those answers are saved | Keep |
| `Insights > Insight 1 loaded`, `finished` | "Así se ve tu rancho hoy" | Keep both |
| `Create cow onboarding > start`, `end`, `skipped` | The first animal, `/primera-vaca` | Keep all three |
| `Cow compare > loaded`, `finished` | The new onboarding leaves this out on purpose | Drop |
| `Onboarding > Goals` | Left out on purpose | Drop |
| `onboarding_paywall_loaded` | The offer, `/oferta` | Keep |
| `Schedule call membership onboarding` | The "Agenda un demo" button | Keep |
| `call scheduled` | A second name for the event above | Drop |
| `View > Annual Membership`, `Monthly` | A plan's button is tapped | Keep both |
| `Viewed > Milk Logs` | Milk, `/leche` | Keep |
| `Viewed > Animal list` | Animals, `/vacas` | Keep |
| `Viewed > Task list` | Tasks, `/tareas` | Keep |
| `Action > Milk Price update` | Prices, `/leche/precios` | Keep |
| `Action > Task creation end` | A new task is saved | Keep |
| `Action > Milking cows change log` | The new app counts the cows by itself | Drop |
| `Action > Task creation start`, `View > Task creation start: form` | Saving the task says enough | Drop |
| `Create animal > Cow form extended` | Same form, but no decision depends on it | Drop |
| `Action > Invite user start`, `Viewed > My profile` | They exist, but no decision depends on them | Drop |
| `View > Cow profile`, `Cow logs`, `Cow Nutrition logs`, `Cow Genealogy logs` | Same | Drop |
| `$ae_session`, `$ae_updated` | Only the phone app sends them. Mixpanel works out web visits by itself | Drop |
| The OneSignal events | OneSignal keeps sending them | Nothing to do |

- **`Welcome >  Herd size` and `Welcome >  Herd size captured` have two spaces after the `>`.** With one space,
  Mixpanel would treat them as different events.
- Nothing is renamed. Your saved funnels keep working for the old app.

## 3. What the new app will track

**How to read it**
- An event that says a screen "opens" is sent once per visit to that screen, not each time it redraws.
- **Who:** before signing in, an anonymous visitor (decision 1). From sign-in on, the person using the app, even when
  the ranch is someone else's. When they sign in, their anonymous steps join their account.
- **New** marks an event the old app didn't have.

### Onboarding and sign-up

| Event | When it is sent | Extra details | What it helps you decide |
|---|---|---|---|
| `Onboarding > Slides start` | The welcome screen opens. Farmers who come back to log in also see it | – | Does the first screen lead to sign-up? |
| `Signup start` | The sign-up form opens | `invited` | How many leave without an account? The old app's weak point |
| `User > Sign Up General` | Our server confirms a new account | `method`, `invited` | The sign-up rate |
| `User > Sign Up Google`, `Apple`, `Regular` | The same moment, one of the three | `invited` | Which way to sign up deserves the best place |
| `Login` | Someone with an account signs in by hand. Reopening the app doesn't count | `method` | How many old farmers come back |
| `Welcome >  Herd size` | The questions about the ranch open | – | Do new accounts reach the first step? |
| `Welcome >  Herd size captured` | The answers are saved | `herd_size` (decision 2) | Are four questions too many? Who are our farmers? |
| **New** `Ranch questions skipped` | "Omitir por ahora" on that screen | – | Same. Without it, skipping looks like leaving |
| `Insights > Insight 1 loaded` | "Así se ve tu rancho hoy" opens. Correcting the numbers doesn't count again | `numbers_look_right` | Do farmers mistype their litres? |
| `Insights > Insight 1 finished` | They continue from that screen | – | Does the result push them on? |
| `Create cow onboarding > start` | The first-animal screen opens, on its SINIIGA question | – | Do they get as far as their first cow? |
| `Create cow onboarding > end` | The ranch's first animal is saved, now or days later | `animal_kind`, `when` | The old app lost 70% here. Is the new form easier? |
| `Create cow onboarding > skipped` | After "Omitir por ahora", they choose "Ver un rancho de ejemplo" or "Ir a mi rancho vacío". Going back to register doesn't count | `went_to` | Is the demo a good second chance? |
| **New** `Demo ranch opened` | The demo ranch opens from the button | `from` | Is the demo used? |
| **New** `Demo tour finished` | The last stop of the tour is done. It happens in the demo ranch, so `is_demo` is yes: leave that filter out to see it | – | Is the tour too long? |

### Paywall and payment

| Event | When it is sent | Extra details | What it helps you decide |
|---|---|---|---|
| `onboarding_paywall_loaded` | The offer after the first animal shows its plans | `pay_by`, `currency` | The start of the sales report |
| **New** `Membership page viewed` | "Membresía", `/membresia`, shows its plans to someone without one | `pay_by`, `currency`, `opened_from` | Which locked feature makes farmers look at the plans? |
| `View > Annual Membership` | The yearly plan's button is tapped | `place`, `pay_by` | Which plan attracts more |
| `View > Monthly Membership` | The monthly plan's button is tapped | `place`, `pay_by` | Same |
| **New** `Checkout opened` | The card form opens | `plan`, `currency`, `place` | How many get as far as the card |
| **New** `Checkout not completed` | The try ends without a sale | `plan`, `currency`, `place`, `result` | Is it the price, or the card failing? |
| **New** `Membership purchased` | The payment is confirmed in the app | `plan`, `currency`, `amount`, `place` | The sale |
| **New** `WhatsApp payment tapped` | "Usar otro método de pago por WhatsApp" is tapped in the offer, or "Escríbenos por WhatsApp" in Membresía | `place` | How many would rather not use a card? |
| `Schedule call membership onboarding` | "Agenda un demo" is tapped. It doesn't prove the call was booked | `place` | Do farmers want to talk before paying? |

**`Membership purchased` is not your accounting.** RevenueCat is. Mixpanel won't see:
- renewals and cancellations;
- sales closed on WhatsApp;
- purchases in the phone stores;
- a payment confirmed after the farmer closed the app and never came back to that screen.

Someone who pays while the demo ranch is open counts with `is_demo` = yes, so the reports leave that sale out. It should be rare.

### Daily use

| Event | When it is sent | Extra details | What it helps you decide |
|---|---|---|---|
| **New** `Milk log saved` | Milk is saved, for the herd or for cows, corrections included. Saving many cows at once counts once | `log_type`, `day`, `edited`, `offline` | The main habit. Activation and retention use it |
| `Viewed > Milk Logs` | The milk section opens. Changing tabs doesn't count | – | Do they look without logging? |
| `Viewed > Animal list` | The list of animals opens | – | Which section is used most |
| `Viewed > Task list` | The tasks open | – | Same |
| `Action > Task creation end` | A task made by hand is saved | `category`, `frequency` | Do farmers plan with the app? |
| `Action > Milk Price update` | A price is saved in Precios. The onboarding's price doesn't count | `edited` | Do they care about the money side? |

### The extra details, one by one

| Detail | Values |
|---|---|
| `method` | `google`, `apple`, `email` |
| `invited` | Yes if they came from an invitation to someone else's ranch |
| `herd_size` | `1-19`, `20-49`, `50-79`, `80-150`, `151+` |
| `numbers_look_right` | No if the app warned that the litres per cow look wrong |
| `animal_kind` | `VACA`, `VAQUILLA`, `TORO` and so on |
| `when` | `onboarding`, or `later` from the normal animal form |
| `went_to` | `demo`, `home` |
| `from` | `onboarding`, `settings` |
| `pay_by` | `card`, or `whatsapp` where cards can't be used |
| `opened_from` | `tasks`, `ranches`, `users`, `other` |
| `place` | `offer`, `membership` |
| `plan` | `monthly`, `yearly` |
| `currency`, `amount` | What RevenueCat charged, such as `MXN` and the price |
| `result` | `closed`, `failed`, `not_started`, `unconfirmed` |
| `log_type` | `herd`, `cow` |
| `day` | `today`, `earlier` |
| `edited` | Yes if it corrects something already saved |
| `offline` | Yes if it was saved without signal |
| `category`, `frequency` | The task's, such as `SALUD` and `WEEKLY` |

### On every event

| Detail | Value | Why |
|---|---|---|
| `platform` | `web` | Separates the new app from the old one, which sends no `platform` |
| `is_demo` | Yes in the demo ranch, no anywhere else, also before signing in | Keeps practice out of your numbers |
| `app_version` | The code version that was running | Shows whether a release changed a number |

Mixpanel also adds the browser, the type of device, the screen size, the ad campaign that brought the visitor, and the
city (decision 3).

### Who the person is

- **At every sign-in**, Mixpanel gets the account id that Firebase gives, the same one RevenueCat and OneSignal use.
- **At sign-out**, it forgets who it was, so a shared phone doesn't mix two people.
- **Never sent:**
  - email, name or phone;
  - the names of ranches or animals;
  - notes, or what someone types in a search;
  - litres, or the price of milk.
- **Page addresses aren't sent either.** Mixpanel adds them by default. Ours can hold a cow's name from a search, or the
  secret code of an invitation, so that is turned off.
- **With the switch off**, Mixpanel isn't loaded and nothing is sent.
- **Without signal**, the app works the same. Its events wait on
  the phone and go out when the signal returns. Some are lost: when
  the app is opened and closed without signal, or when the signal is too weak but the phone says it has one. So farmers
  in the field are counted a little low. Their records are never lost.

### Names compared with OneSignal

OneSignal's events start messages. Mixpanel's count steps. They look alike but don't happen at the same moment, so
sharing a name would mislead you:

| Moment | Mixpanel | OneSignal | Why they differ |
|---|---|---|---|
| New account | `User > Sign Up General` | `account_created` | OneSignal waits until the email is confirmed. The old name keeps the comparison with the old app |
| First animal | `Create cow onboarding > end` | `first_cow_registered` | OneSignal's goes to the ranch's owner, whoever saved it |
| Milk | `Milk log saved` | `milk_logged` | OneSignal's is sent once a day at most, to the owner |
| Membership | `Membership purchased` | `membership_started` | OneSignal's also covers phone stores and memberships given by support |

### Left out on purpose

- **Heats, pregnancies, calvings and treatments.** The old app has no numbers to compare with and no report needs them
  yet. They are the first thing to add if you want to know which daily work keeps farmers.
- Animals after the first one, groups, invitations, reports and settings.

## 4. Your reports in Mixpanel

You build these once in Mixpanel: **Create new**, then **Funnels** or **Retention**. Names must be picked from the list,
not typed. They appear there after the first event arrives.

**In every report**, add the filters `platform` = `web` and `is_demo` = false.

**When you break a report down, use a detail its first step has.** People who stopped before the step that carries it
would show as "not set". The breakdowns below follow this rule.

### A. Web onboarding

| Step | Event | Old app, Jul–Sep |
|---|---|---|
| 1 | `Onboarding > Slides start` | – |
| 2 | `Signup start` | 268 |
| 3 | `User > Sign Up General` | 37 |
| 4 | `Welcome >  Herd size` | 37 |
| 5 | `Welcome >  Herd size captured` | 35 |
| 6 | `Insights > Insight 1 loaded` | 34 |
| 7 | `Insights > Insight 1 finished` | 30 |
| 8 | `Create cow onboarding > start` | 30 |
| 9 | `Create cow onboarding > end` | 9 |
| 10 | `onboarding_paywall_loaded` | 9 |
| 11 | `Membership purchased` | Not measured |

- **Time to finish:** 30 days. The onboarding can be left and picked up later.
- **Break it down by:** the ad campaign (`utm_campaign`).
- **For the size of the herd:** make a copy that starts at step 5, and break it down by `herd_size`.
- **On steps 2 and 3, filter `invited` = false.** Workers invited to a ranch follow another path.
- **What you will see:** one bar per step, each shorter than the last, with the percentage that got there. The biggest
  drop is where to work. In the old app there were two: creating the account (268 to 37) and saving the first cow
  (30 to 9).
- **Skipping:** someone who skips the ranch questions stops at step 4 here, even if they go on to pay. Report B counts
  them.

**Comparing with the old app:**
- The old column is a 30-day funnel from "Signup start", which I ran without saving it. Compare percentages from step 2.
- Step 1 isn't comparable: the old one was slides, and the new one is also seen by farmers who come back.
- "First App Open" can't be used, because the web doesn't have it.
- For both in one report, remove the `platform` filter and break down by `platform`. The old app shows as "not set".
- The old app also showed the offer to people who skipped their first cow. The new one doesn't.

### B. Short onboarding

`User > Sign Up General` → `Create cow onboarding > start` → `Create cow onboarding > end` →
`onboarding_paywall_loaded` → `Membership purchased`

- **Time to finish:** 30 days. **Break it down by:** `method`.
- It includes those who skipped the questions, so use this one for the real sign-up-to-purchase rate.

**Second chance:** a small funnel for those who skip.
`Create cow onboarding > skipped` → `Create cow onboarding > end`, 30 days, broken down by `went_to`. It tells you
whether the demo ranch brings farmers back to register a real cow. The skip happens in their own ranch, so the `is_demo`
filter doesn't hide it.

### C. Paywall to purchase

`onboarding_paywall_loaded` → `Checkout opened` → `Membership purchased`

- **Time to finish:** 7 days.
- **Break it down by:** `currency`, to compare Mexico with other countries.
- **By plan:** make a copy with only `Checkout opened` → `Membership purchased`, and break it down by `plan`. Nobody has
  chosen one before that.
- Make a copy that starts with `Membership page viewed`, broken down by `opened_from`, for those who buy later.
- The old app can't be compared: it never measured purchases.

What it will look like (**invented numbers**):

| | Saw the offer | Opened the card form | Paid |
|---|---|---|---|
| MXN | 40 | 12 (30%) | 5 (13%) |
| USD | 4 | 1 (25%) | 0 |

### D. Activation

`User > Sign Up General` → `Milk log saved`

- **Time to finish:** 7 days. **Break it down by:** `method`.
- **By size of the herd:** make a copy that starts with `Welcome >  Herd size captured`, broken down by `herd_size`.
- Filter `invited` = false on the first step.
- **What you will see:** two bars and one number, "X% of new accounts logged milk in their first week".
- The old app can't be compared: it only counted *looking at* the milk records.

### E. Weekly retention

In **Retention**: they first do `Milk log saved`, then come back and do `Milk log saved`, by week.

What it will look like (**invented numbers**):

| First log in the week of | Farmers | Week 1 | Week 2 | Week 3 | Week 4 |
|---|---|---|---|---|---|
| 4 January | 10 | 70% | 60% | 50% | 50% |
| 11 January | 14 | 64% | 57% | 50% | |

If the line goes flat, those farmers have the habit. If it goes to zero, nobody stays.

### Your existing reports

- The 17 saved funnels start with "First App Open", so the web app never enters them. They stay as the old app's record.
- **"Paywall loaded" and any other chart that counts a kept event will start to include the web app.** To keep them as
  the old app only, add the filter `platform` is not set.

## 5. Setup

What you do, now that it is built. The exact steps are in `docs/hosting.md`:

1. **Create a second Mixpanel project,** "Smartbell staging". Test traffic goes there. The real numbers are so small that
   a day of testing would hide them.
2. **Check how each project joins identities.** In both projects open **Project Settings** and find the identity
   merge setting ("Simplified" or "Original"). Tell the agent what each one says.
   - Choose **Simplified** for the staging project before it gets any event, unless the real one says "Original": then
     choose the same, so the test is a true one.
   - Mixpanel [doesn't let you change it](https://docs.mixpanel.com/docs/tracking-methods/id-management) once a project
     has data, so don't try on the real project.
3. **Give the agent both project tokens.** Each is in **Project Settings**. A token only lets an app send events, not read
   your data.
4. **Test on staging.** Sign up with a test account and look for your steps in the staging project.
5. **Production is switched on last,** only when the privacy notice and the terms are public on smartbell.app and the
   notice names Mixpanel. It is the same rule you set for Clarity.

**Cost: nothing expected.** The free plan covers [1 million events a month](https://mixpanel.com/pricing/), counted across
all your projects (checked on 2026-12-30). The old app's busiest three months had 4,800.

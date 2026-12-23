# Spike: which smart devices Smartbell can connect to

Date: 2026-12-22. Card: `smart-devices-which-ones-on-the-market-can-smartbell-connect`. Status: desk research only. No vendor was contacted, no account was created and no API was called with credentials. Prices and Mexican distribution need confirming with the vendors.

**Bottom line.** Connect **Cowmed** collars first. It is the only vendor we found that has both public API documentation and confirmed sales in Mexico, and its Mexican partner UCCA serves herds of Smartbell's size. Keep **Nedap** as the second vendor: it sells in Mexico and has had a partner API, but its developer site is offline today. Before building anything, the founder should confirm two things with Cowmed: that a third party like Smartbell can get API access, and how many Smartbell ranches have or want collars. Two smaller pieces need no vendor's permission: importing weights from a scale's CSV file, and reading RFID tags with a stick reader.

Keep the "Aretes inteligentes" tile hidden until a first vendor is connected. When it returns, call it **"Dispositivos"**: the best first product is a collar, not an ear tag.

---

## 1. What is on the market

How to read the API column:

- **Public docs**: anyone can read the technical documentation. Using it still needs credentials.
- **On request**: the vendor says it has an API and gives access case by case.
- **Partners only**: integrations with other software exist, but we found no public documentation.
- **File**: the user exports a file.

"MX" is what we could confirm about sales in Mexico. "Not confirmed" means we found no evidence, not that it isn't sold.

### Collars, ear tags and pedometers for heat, rumination and health

| # | Product | Measures | API | MX | Fit |
|---|---|---|---|---|---|
| 1 | **Cowmed** collar (Brazil) | Heat with best insemination time, health level, rumination | **Public docs** ([API](https://docs.partners.cowmed.com.br/)). OAuth 2, permissions by scope, ICAR format, polling | **Yes**, since 2023 through MexiCow ([Cowmed](https://www.cowmed.com.br/es/)), and through the UCCA cooperatives in Jalisco ([Cowmed blog](https://cowmed.com.br/blog/parceria-cowmed-e-ucca-tecnologia-e-cooperativismo-conectando-brasil-e-mexico/)) | Dairy. Leasing available |
| 2 | **Nedap** CowControl / SmartTag, neck or leg (Netherlands) | Heat, rumination, eating, lying, steps, location | **On request.** OAuth 2 per farm, test farm, polling, farm syncs about every 10 min ([archived docs, Mar 2025](https://web.archive.org/web/20250319102850/https://connect.nedap-livestockmanagement.com/api-guide/frequently-asked-questions/)). **The developer site did not resolve on 2026-12-22** | **Yes**, with Mexican farm testimonials ([Nedap MX](https://campaigns.nedap-livestockmanagement.com/smarttagmx)) | Dairy |
| 3 | **SenseHub Dairy** collar or ear tag (Allflex / MSD, formerly SCR Heatime) | Heat, rumination, health | **Partners only.** "Over 35" herd programs connect ([Merck](https://www.merck-animal-health-usa.com/hub/sensehub/sensehub-dairy/)) | **Yes** ([Allflex México](https://www.allflex.global/mx/); [older Heatime case in Mexico, 250 cows](https://www.contextoganadero.com/internacional/uso-del-collar-heatime-potencio-una-lecheria-en-mexico)) | Dairy; a beef version exists |
| 4 | **CowManager** ear sensor (Netherlands) | Heat, health, nutrition, location | **Partners only** ([integrations list](https://www.cowmanager.com/cow-management/integrations/)) | Not confirmed | Dairy |
| 5 | **Afimilk** AfiCollar / AfiAct pedometer (Israel) | Heat, rumination, eating | **Partners only.** An AfiFarm–MINDA API exists ([product](https://www.afimilk.com/solution/aficollar/)) | Not confirmed | Larger dairies |

### Rumen boluses

| # | Product | Measures | API | MX | Fit |
|---|---|---|---|---|---|
| 6 | **smaXtec** (Austria) | Inner temperature, activity, rumination; pH on one model; heat, calving and health events | **Public docs** ([integration API](https://api.smaxtec.com/integration/v2/)). User and password give a token valid about 1 day; polling; has an ICAR "attentions" endpoint | Not confirmed | Dairy |
| 7 | **Moonsyst** (Hungary / Ireland) | Temperature, activity, pH model | **Unverified.** "Can integrate with other farm systems" is marketing only ([site](https://moonsyst.com/)) | Not confirmed | Dairy and beef |

### Milk meters, parlours and robots

| # | Product | Measures | API | MX | Fit |
|---|---|---|---|---|---|
| 8 | **Lely** Astronaut robot / Horizon | Milk per visit and quality, feed, activity, rumination | **Partial public docs** ([third-party API](https://api-integration.lely.com/)). Polling, no push. How to get access is not stated | Not confirmed | Robot farms only |
| 9 | **GEA** DairyNet / DairyPlan | Milk and feed results per cow | **Local interface**: ICAR JSON or CSV over HTTP inside the farm for DairyNet; ADIS or CSV for older DairyPlan ([GEA data sheet](https://www.gea.com/en/assets/347496/)). No cloud API found | GEA has a [Mexican office page](https://www.gea.com/es/mexico/); models not confirmed | Medium to large |
| 10 | **DeLaval** DelPro / Plus | Milk per cow, activity | **Partners only.** A [developer portal](https://developer.delaval.com) exists behind a login; contents not seen | DeLaval has a [Mexican site](https://www.delaval.com/es-mx/); models not confirmed | Medium to large |

### Scales

| # | Product | Measures | API | MX | Fit |
|---|---|---|---|---|---|
| 11 | **Tru-Test** S3 / ID5000 / XR5000 (Datamars) | Weight with tag number | **File** (CSV), plus **partners only**: CattleMax imports straight from the Datamars cloud ([CattleMax](https://help.cattlemax.com/article/640-datamars-connection)). Bluetooth to apps ([AgriWebb](https://help.agriwebb.com/en/articles/4217670-connecting-the-tru-test-xr5000-or-id5000-iam)) | Not confirmed | Mainly beef; any size |
| 12 | **Gallagher** scales / Animal Performance | Weight with tag number | **File** (CSV export, [FAQ in Spanish](https://am.gallagher.com/es-AR/Products/Animal-Performance-FAQs)); **partners only** for direct links ([list](https://am.gallagher.com/en-AU/Products/Animal-Performance-Integrations)) | Not confirmed | Mainly beef; any size |
| 13 | **Optiweigh** in-paddock scale (Australia) | Weight without handling | **Partners only** ([list](https://www.optiweigh.com.au/integrations/)); CSV | Not confirmed; site names US, Canada and Australia | Beef on pasture |

### GPS and virtual fences

| # | Product | Measures | API | MX | Fit |
|---|---|---|---|---|---|
| 14 | **Digitanimal** GPS collar (Spain) | Location, surface temperature, movement | **On request.** EarthRanger already pulls from it with user and password ([EarthRanger](https://support.earthranger.com/en_US/animal-tracking/digitanimal)) | Not confirmed; app is in the Mexican App Store | Beef on open range |
| 15 | **Ceres Tag** satellite ear tag (Australia) | Location, activity, alerts | **Partner program**, 18 integrated programs ([partners](https://cerestag.com/software-partners)) | Not confirmed | Beef on open range |
| 16 | **701x** GPS ear tag (US) | Location, activity alerts | **Public API file** ([api.701x.com](https://api.701x.com)), but it is the API behind their own app. Whether third parties may use it is unverified | Not confirmed | US beef |
| 17 | **Halter** virtual-fence collar (New Zealand) | Location, heat, health | **Partners only**; exchanges records with CRV myHERD ([CRV](https://crv4all.co.nz/nz/news/record-it-once-myherd-now-connects-with-halter)) | Not listed. In Uruguay and Argentina ([iProfesional](https://www.iprofesional.com/negocios/472329-halter-desembarca-en-argentina-con-collares-gps-para-el-ganado)) | Pasture dairy and beef |
| 18 | **Nofence** virtual-fence collar (Norway) | Location, fence alerts | **None found** ([site](https://www.nofence.com/)) | **Not a listed market** | Grazing |

### RFID stick readers

| # | Product | Measures | API | MX | Fit |
|---|---|---|---|---|---|
| 19 | **Allflex** RS420, AWR250, AWR300 | The number of an electronic ear tag | **None needed.** They send the number over Bluetooth or USB. RS420: Bluetooth serial and USB keyboard mode ([manual](https://www.manualslib.com/manual/1267431/Allflex-Rs420.html)). AWR300: Bluetooth keyboard mode reported in a search summary, but its source page is gone, so unverified | **Yes** for RS420 and AWR250 ([Allflex México](https://www.allflex.global/mx/identificacion-de-animales/identificacion-electronica/)) | Any herd with electronic tags |
| 20 | **Tru-Test** XRS2i / SRS2i | Same | **None needed**; Bluetooth to a scale or app. Keyboard mode unverified | Not confirmed. US price about $1,440–$2,700 ([example](https://www.cattlescales.com/products/tru-test-xrs2i-stick-reader)) | Same |

---

## 2. What shapes the choice

- **Cowmed's partner UCCA serves herds like ours.** UCCA has 17 cooperatives, 2,650 producers and about 150,000 cows in Los Altos de Jalisco. That averages about 57 cows per producer.
- **Cowmed needs stable internet where the cows are.** Its antennas store data during short cuts ([Cowmed FAQ](https://www.cowmed.com.br/es/)).
- **Cost is unknown for Mexico.** The only figure found is Brazilian: about R$18 per cow per month plus the collar, from a [2025 press article](https://www.jornaldocomercio.com/ge2/noticias/2025/07/1212380-startups-gauchas-miram-no-mercado-internacional-na-expansao-de-negocios.html).
- **Every documented cloud API is polled.** None of the documentation we read for Cowmed, smaXtec, Nedap or Lely offers a push to our server. A scheduled job is enough, so we don't need a live-data system.
- **There is a shared format.** ICAR's [Animal Data Exchange](https://github.com/adewg/ICAR) defines heats, milkings, weights and "attentions" in JSON. Cowmed follows version 1.3, GEA DairyNet exports it, and smaXtec uses it for attentions. Our internal shape should borrow its names, so a second vendor costs less.
- **Most SINIIGA tags can't be read electronically.** CNOG describes them as barcode tags and, "to a lesser extent", RFID ([ICAR 2026](https://www.icar.org/Documents/Verona-2026/Abstracts/TS03_Reynoso.pdf)). An approved cattle RFID button does exist ([SINIIGA device list, older document](http://www.siniiga.org.mx/docs/Dispositivos_Identificacion_SINIIGA.pdf)). We found no rule making RFID mandatory.
- **iPhones limit Bluetooth readers.** An iOS app can't use Bluetooth serial unless the maker is in Apple's MFi program ([Apple forum](https://developer.apple.com/forums/thread/95083)). Keyboard mode avoids this, because the number is typed into the search box.

---

## 3. Ranking

Each factor scores 1 (poor) to 3 (good), and the score is the four multiplied (maximum 81). For effort, 3 means little work. These are our judgements from the evidence above; an unconfirmed Mexican presence scores 1.

| Rank | Option | API access | Mexico | Data value | Effort | Score |
|---|---|---|---|---|---|---|
| 1 | **Cowmed** | 3 | 3 | 3 | 2 | **54** |
| 2 | **Nedap** | 2 | 3 | 3 | 2 | **36** |
| 3 | RFID stick reader (Allflex) | 3 | 3 | 1 | 3 | 27 |
| 4 | smaXtec | 3 | 1 | 3 | 2 | 18 |
| 4 | GEA DairyNet / DairyPlan | 2 | 3 | 3 | 1 | 18 |
| 6 | Scale CSV import (Tru-Test, Gallagher) | 2 | 1 | 2 | 3 | 12 |
| 7 | SenseHub | 1 | 3 | 3 | 1 | 9 |
| 7 | DeLaval | 1 | 3 | 3 | 1 | 9 |
| 9 | Lely | 2 | 1 | 3 | 1 | 6 |
| 10 | Digitanimal | 2 | 1 | 1 | 2 | 4 |

What would change the order:

- **SenseHub** could move to second if MSD México opens its integration program to us. It may have the larger installed base, so ask ranches which brand they own.
- **smaXtec** ties for first (54) if it turns out to sell in Mexico.
- **Location** scores low because Smartbell has no feature that uses it yet.

---

## 4. How the data maps to Smartbell

### The rule: a device suggests, a person confirms

A device signal must never write a HEAT or ILLNESS event by itself:

- HEAT events can't be deleted, and they need an outcome the collar doesn't know (inseminated or not, clean or not).
- ILLNESS needs a diagnosis, and it moves the cow to the Enfermas group.

So a signal opens or strengthens a **task**, and the person's answer records the event as today. Measurements (milk, weight) can be saved directly, marked with their source.

### Cowmed

| Cowmed data | Smartbell today | What to do | Gap |
|---|---|---|---|
| Heat: time, strength 1–5, best insemination time for conventional and sexed semen | HEAT alert → `HEAT_OBSERVE` task | Open the task, or update the open one, with "El collar detectó celo" and the insemination hours | Alerts store whole days, not hours. No source field |
| Health alert: Challenge, Observation, Critical, then Normal | `HEALTH_FOLLOWUP`, only after a treatment | Task "Revisar a la vaca 0150" for Observation and Critical; close it on Normal | Needs a new task kind, because no illness is recorded yet |
| Rumination alert | Nothing | Skip at first: it describes a group ("set"), not a cow | — |
| Milk per day, in kg | `MilkCowLog`, in litres | Skip at first. Cowmed gets this from other systems | kg → litres (÷ about 1.03) and a source |
| Calving prediction | CALVING alert → `CALVING_OBSERVE` | Later: tighten the window | Same as heat |
| Animals (`managementTag`) and collars | Animal `control_id`, `siniiga` | Suggest matches by tag; a person confirms each one | No device tables |
| Inseminations, pregnancy checks, calvings, dry-offs (accepts writes) | Events | Later: send ours, so nobody types twice | Conflict rules |

### Nedap

| Nedap data | Smartbell | Note |
|---|---|---|
| Heat attentions | `HEAT_OBSERVE` | Same path as Cowmed |
| Health attentions | The new "Revisar" task | Same path |
| Animals, tag numbers ("responders") | Device matching | Same path |
| Daily rumination, eating, lying | Nothing yet | A separate paid package; skip |

### Scales and readers

| Data | Smartbell | Note |
|---|---|---|
| Weight from a CSV file | WEIGHT event (`kg`), which exists | Preview first, and list the rows that match no animal |
| Tag number from a reader | Animal search by `siniiga` | The number arrives with country code 484, so convert it to our `MX-00-…` format (domain model §7.7). Confirm with a real tag |

### Gaps found in the code

1. **No device tables.** `DEVICES_*` permissions and the DISPOSITIVOS history category exist, and nothing uses them yet.
2. **`sync_animal` would close a device's heat alert.** It expires any open HEAT alert the reproductive projection didn't ask for (`app/api/smartbell/services/alert_sync.py`). Device signals need their own table that feeds the task, not rows added to `alerts`.
3. **No source on milk or weight.** `MilkCowLog` keeps one row per cow, day and destination, and the last write wins. A meter could overwrite what a person typed. The rule should be that a person's entry always wins.
4. **Pregnant cows.** A collar can report heat on a cow Smartbell has as GESTANTE. Show it as "Revisar preñez", because it may mean a lost pregnancy.

---

## 5. Integration plan

```
Vendor cloud ──poll──> adapter (one per vendor) ──> device_signals ──> task ──> person confirms ──> event
                                                          │
                        device ──assigned to──> animal ───┘
```

- **Connection** (ranch + vendor): encrypted credentials, last successful sync, status. A failed sync is shown to the user; silence must not look like "no heats".
- **Device**: vendor, type, vendor's id, status. This gives the tile its Inventario, Asignados, Por asignar and Con fallas counts.
- **Assignment** (device ↔ animal, from, to): keeps history, because collars move between cows. A signal belongs to the cow wearing the device at that time.
- **Signal**: type, time, cow, the few values we use, and the vendor's id, unique per connection so that repeated polls don't duplicate it.
- **No raw sensor streams.** Store the vendor's alerts and daily totals only.
- **Polling:** every 15–30 minutes. Heat has an insemination window of hours, so the existing daily job is too slow.

### Proposed cards

Nothing below is created yet. Start 1–3 only after Cowmed confirms access.

| # | Title | Size | Depends on |
|---|---|---|---|
| 1 | Device layer: connections, devices, assignments and signals (server) | M | Cowmed's yes |
| 2 | Cowmed adapter: poll heats, health alerts, animals and collars | M | 1, credentials |
| 3 | Dispositivos screens: connect, match collars to cows, sync status | M | 1 |
| 4 | Collar signals become tasks: heat with insemination hours, "Revisar" for health | M | 1, 2 |
| 5 | "Dispositivos" tile in Reportes › Avanzados, with the four counts | S | 1, 3 |
| 6 | Import weights from a scale's CSV file (Tru-Test, Gallagher) | S | A sample file from a real ranch |
| 7 | Find an animal by scanning its electronic SINIIGA tag (keyboard mode) | S | Ranches with RFID tags; one reader to test |
| 8 | Nedap adapter | M | 1–4, Nedap access |
| 9 | Source on per-cow milk and weights; a person's entry wins | S | Before any milk meter |

The existing backlog idea `milk-meter-and-parlour-software-integrations-for-per-cow-log` should wait for card 9 and for a ranch that has a meter. GEA's data sits on the farm's own network, so it would also need a file upload or a small program on the farm's computer.

---

## 6. Conversations for the founder

**1. Smartbell ranches (first, and free).** Ask 10–15 of them: Do you use collars, smart tags, milk meters or a digital scale? Which brand? Are your SINIIGA tags electronic? Is there internet in the corral? If almost nobody has or wants a device, stop here and leave all the cards in the backlog.

**2. Cowmed, and MexiCow or UCCA.**
- Can herd software like Smartbell get API credentials for ranches in Mexico? Is there a cost or contract?
- How does a farmer authorise us, and is there a test farm? The public docs don't say.
- What are the request limits, and how soon after detection does a heat appear in the API?
- What is the price per cow in Mexico, and the smallest herd they accept?
- They sell their own herd software, Cow Connect, for small farms in Brazil. Do they see Smartbell as a partner or a competitor in Mexico?
- Would UCCA run a pilot with two or three ranches that use both?

**3. Nedap.** Is Livestock Connect still open to third parties, and where is the documentation now? What does the basic connection cost? Who distributes in Mexico?

**4. MSD Salud Animal México (SenseHub).** What does it take to join the 35+ connected programs?

---

## 7. What is not verified

- Nothing was tested against a live API. Cowmed's docs show OAuth 2 and scopes, but not how credentials are issued.
- The Nedap details come from pages archived in 2025. The API may have moved, changed or closed.
- Cowmed's Mexican presence comes from Cowmed's own site. The number of ranches using it in Mexico is unknown.
- Reader modes come from manuals and search summaries, not from a device. Confirm that a reader has **Bluetooth keyboard mode** before buying one for card 7.
- The list isn't exhaustive. Left out for lack of usable evidence: Dairymaster MooMonitor, mOOvement, Smart Paddock, HerdDogg, Vence and Gallagher eShepherd.

---
id: legacy-firestore-import
title: Import legacy Firestore data into Postgres
summary: One-off, re-runnable import of the FlutterFlow app's Firestore data (users, ranches, members, cows, bulls, groups, weights, diets, milk logs, prices, tasks) into the new schema, keyed by Firebase uid, with value normalisation.
---

# Import legacy Firestore data into Postgres

## Problem

Existing users (about 24 active) must keep their herds and milk history when the new app replaces the old one in the stores.

## Why

It lets the new app ship as an update under the same bundle id, without data loss.

**Depends on:** `core-data-model`, `auth`, `milk-api`, `animal-api`.

## What it touches

`app/api/smartbell/legacy_firestore/*` (read-only Firestore reader, mappers, potrero naming, dry-run report), migration `0013` (`legacy_import_map`, `milk_prices`, `animals.legacy_siniiga`, `ranches.has_siniiga_numbers`). The spec first said `app/api/alembic/…`; the repo's Alembic folder is `migrations/` and holds schema changes only, so the import is a package of the API.

**Figma:** n/a (no UI)
**Inventory:** spikes/flutterflow-audit.md §2, §8 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Per `docs/spikes/flutterflow-audit.md` §2 and §8. Read with a read-only credential. Normalise values stored as translated dropdown text (mixed English/Spanish, trailing spaces) into our enums. Report the ones that don't map. Cows and Bulls become Animal; diet, weight, group and removal records become events; the herd milk log by destination becomes MilkHerdLog; MilkPrices becomes a new ranch setting history. SINIIGA: keep the legacy value in a `legacy_siniiga` field when it doesn't match our format. Idempotent by Firestore doc id. A dry run prints counts and anomalies.

SINIIGA: convert `484-00-…` to `MX-00-…` (domain-model §7.7). Values that don't parse import as empty and are listed in the dry-run report, so the import never stops on them and the owner can fix them. A number two active animals share stays with one of them (founder's decision below); the other imports without it. `Ranches.siniigaNumbers` becomes `has_siniiga_numbers`, with missing as false, so nobody is asked again.

Roles: map each `workesList.rol` value, in English or Spanish, to a role in domain-model §7.8. "Encargado"/Foreman imports as Administrador (founder, 2026-12-04). Any other value that doesn't map imports as Nutriólogo, the role with the least access, and is listed in the report.

Report how many users without an active Pro own more than one ranch (see `plans-billing`).

Potrero names (founder, 2026-11-27; from `keep-potrero-names-unique-per-ranch-in-the-database`).
The database refuses two potreros with the same name in a ranch (trimmed, ignoring case; accents
count), presets included. The import moves each ranch's own potreros, so these rules apply within
one ranch at a time:

1. **Duplicates in the old app** (two "Lote 1"): import both and rename the later one by creation
   date to "Lote 1 (2)", then "(3)" and so on, skipping any suffix already taken. Every cow stays in
   its potrero. A duplicate preset name ("Secas" twice) merges instead (rule 3).
2. **Old potrero called "General"** (any case): merge it into the new app's General. Its cows go to
   General, and no second potrero is created.
3. **Old potrero named like a preset** ("Secas", "Alta producción", "Recién paridas", "Enfermas",
   any case): import it as that preset, so it gets the preset's behaviour and the farmer can't add
   the preset a second time. If the ranch has that preset already (a second "Secas", or one made in
   the new app), it merges into it like rule 2: its cows and moves go to that one potrero
   (founder, 2026-12-04).
4. **Re-running the import after go-live** (the rancher has created "Lote 5" in the new app and the
   old data also has "Lote 5"): the imported one becomes "Lote 5 (2)", as in rule 1. Re-runs stay
   idempotent by Firestore doc id, so a potrero imported before isn't renamed again.
5. **Report:** the dry run and the real run list every rename and merge, one line per ranch in
   plain Spanish that support can pass on: «Rancho X: el potrero "Secas" se importó como
   "Secas (2)" porque ya había uno con ese nombre.»

### How to run it (builder, 2026-12-02)

```
cd app/api
uv run python -m smartbell.legacy_firestore read --out /secure/dir   # read-only credential only
uv run python -m smartbell.legacy_firestore import /secure/dir --dry-run
uv run python -m smartbell.legacy_firestore import /secure/dir [--revenuecat]
```

After a real import, run `uv run python -m smartbell.jobs.backfill_herd_counts` (from #55) so the
past daily cow counts get filled.

- **Migration number:** the migration is `0013_legacy_import` (`down_revision = "0012"`), after
  #55's `0011` herd_daily_counts and tasks-engine's `0012` (rechained on merge, planner, 2026-12-02).

- `read` is the only step that talks to Firebase. It calls only `collection().stream()` and
  `collection_group().stream()` with application default credentials, so it needs a read-only
  identity (`roles/datastore.viewer`). It creates nothing in the cloud. The folder holds emails and
  phones, so keep it on an encrypted disk and delete it afterwards.
- `import` runs against `DATABASE_URL`, local or staging. A database not on localhost must be
  named with `--remote-host` (staging). `ENV=prod` is refused unless `--production-approved` is
  passed, which needs the founder's OK. `--revenuecat` can't be combined with `--dry-run`. A dry run does the whole import
  in one transaction and rolls it back, so its counts and renames match the real run's.
- The report gives counts, dropdown values and document ids. People appear as `user-<hash>` tags,
  never as an email, phone or name.

### Decisions and assumptions (builder, 2026-12-02; open to change)

- **Idempotency:** `legacy_import_map` keeps (collection, doc id) → row. A re-run skips mapped
  documents and leaves their rows alone, including edits made in the new app. A row the owner has
  since deleted stays deleted, along with anything that hung off it.
- **Herd milk:** `total_liters` = tank + calves + antibiotics. Several logs on one day are added
  up (taken as separate milkings), and the report counts those days. An existing herd log, cow
  log or price for a day is never changed, whether the new app or an earlier run wrote it. A
  later legacy document for that day is skipped and reported. The per-destination split survives
  only in the per-cow logs (`milk_cow_logs`); MilkHerdLog has no destination columns.
- **Milk prices:** new `milk_prices` table (ranch, effective_on, price_per_liter). With two
  prices on one day in the same run, the later one wins.
- **Users:** keyed by Firebase uid. A user already signed in to the new app is linked, not
  duplicated. A user with no email, or whose email belongs to another account, is skipped and
  reported, except an empty old account whose email twin has the ranch (decision 8). `premium` is ignored: with `--revenuecat`, Pro comes from RevenueCat's live state
  (`services.revenuecat.import_pro_entitlement`). If RevenueCat doesn't answer for an owner, that
  owner is reported as not checked and the import goes on. Note that RevenueCat's v1 GET creates a
  customer record for an unknown id.
- **Members:** only `workesList` entries become memberships. A non-owner listed as "Dueño"
  imports as Admin and is reported. Foreman/Encargado imports as Admin (founder's decision).
- **Animals:** an unmapped breed imports as OTRA, an unmapped crossbreed level as FB, an
  unmapped stage as AUTO. A duplicate internal ID gets " (2)". A missing birthday uses the
  creation date. "Data error at log" leftovers are skipped. An unmapped removal reason imports as
  VENTA_OTRO_RANCHO, which keeps the SINIIGA free. A removal with no `DeleteAt` is dated by the
  live app's last update (reported), never by the import date. A value too big for its column
  (litres, kilos, price, herd size) is skipped and reported; it doesn't stop the run. `LastCalving` becomes a CALVING event and
  `LactatingCycle` the declared lactations, so the repro engine projects the lactation. Grandparent
  refs, `DIM_Cow`, `Healthy` and height are dropped. Photos keep their old URL (no storage copy).
- **Potreros, rule 3:** a preset-named potrero becomes the preset if the ranch doesn't have that
  preset yet, and keeps the farmer's name ("Secas"). Otherwise it merges into the ranch's preset.
### Founder's decisions on the first dry run (2026-12-04)

The first real dry run (2026-12-03) found these cases. The report counts each under "Decided by
the founder", not as an anomaly.

1. **Ranches whose owner deleted their account** (the owner's `Users` document is gone): skipped
   with everything under them (potreros, animals and their records, milk, prices, tasks). Nobody
   could see them in the new app. "Deleted" means not in the export's Users and not signed in to
   the new app. A ranch whose owner exists but wasn't imported (no email, or an email already
   taken), or one that still has imported members, is still an anomaly for support.
2. **A SINIIGA two active animals share** (the same number written as `14…` and `484-00-14…`):
   the animal with more history keeps it: events (moves, a last calving), weights, milk logs and
   diet changes. On a tie, the one registered first, then the lower document id. The other
   imports without it (the number stays in `legacy_siniiga`) and is listed under "SINIIGA para
   corregir en la app", naming the animal that kept it, for the rancher to fix. A number an
   active animal in the new app holds already stays with that animal.
3. **A duplicate preset potrero** (two "Secas", made in the same minute by the old app): merged
   into one potrero, not "Secas (2)" (rule 3). Moves into either go to the merged one, and a
   description fills the merged one's if it has none. A preset that picks its own cows (AUTO)
   takes none in: the old one is then an ordinary name, "Secas (2)".
4. **`workesList.rol` "Encargado"**: imports as Administrador.
5. **`AgeClass_Bull` "Novillo/Ternero (9-24 meses)"**: imports as NOVILLO.
6. **A move into a potrero that no longer exists** (no potrero of that name in the ranch): the
   move is skipped. The cow's current potrero is still imported, and her next move has no "from".
   A move whose potrero can't be told apart (two potreros had the name), wasn't imported, or that
   was made in another ranch stays an anomaly.
7. **An unreadable `Ranches.location`**: the ranch imports with no location; the owner can set it.

### Founder's decision on test accounts (2026-12-19)

8. **Smartbell test accounts** (`testNN@smartbell.com`, the team's throwaway logins): left out,
   and so is every ranch only they own, with everything under it, like decision 1. A test
   account's place on a real ranch's `workesList` is left out too. A test-owned ranch that a real
   person still works is an anomaly for support. Other `@smartbell.com` accounts (`soporte@`,
   named people) import as usual. A re-run leaves rows an earlier run already made: the rule
   keeps them out of an import into a fresh database (production).
8. **Two old accounts with one email** (the same person): the one that owns or works a ranch is
   imported, whatever its order, and the empty one is left out. So the ranch is kept and the
   login the person uses keeps working; signing in with the empty account's login gets
   "email in use". The old emails were never verified, so when more than one of the accounts has
   a ranch nothing merges: the later one stays an anomaly for support. An email already on an
   account made in the new app is still skipped and reported.

- **Left behind:** `Cows_In_Production_change` and the unused collections are counted, not
  imported. Alerts and tasks for imported animals come from the next daily job.

## Effort

M.

## Acceptance

- [x] A dry run against a Firestore export prints counts per collection and the unmapped values.
- [x] A re-run creates no duplicates.
- [x] Potrero names follow the five rules above, and the report lists every rename and merge.
- [ ] A migrated test user sees the same animals and milk history in the new app (human).
- [ ] Tests for the new code pass in CI.

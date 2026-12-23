---
id: smart-devices-which-ones-on-the-market-can-smartbell-connect
title: Smart devices: which ones on the market can Smartbell connect to
summary: "Research and plan: list the smart devices for cattle (ear tags, collars, boluses, pedometers, milk meters, scales and others) whose makers offer an API we could use, what data each gives and how it maps to Smartbell, then plan the integration. Until then the 'Aretes inteligentes' tile is hidden from Reportes > Avanzados."
verifiedAt: 2026-12-23
---


# Smart devices: which ones on the market can Smartbell connect to

## Problem

Smartbell's design promises smart devices (the "Aretes inteligentes" tile in Reportes › Avanzados, `docs/design-inventory/alerts-dashboard-reports.md` line 284; waitlist teasers in `mobile-core.md` line 381 and `web-onboarding-registry.md` line 468). The role matrix already has device permissions (`DEVICES_ADD_VIEW`, `DEVICES_ASSIGN`, `DEVICES_DELETE` in `app/api/smartbell/security/permissions.py`). But we don't know which real devices exist, which have an API we can use, or what data they'd give us. The founder removed the ear-tag tile from #95 until this list exists (founder, 2026-12-22).

## Why

Device data (activity/heat, rumination, health, milk yield, weight, location) feeds the features Smartbell already has: heat tasks, health follow-ups, per-cow milk logs, reports. Picking integrations blind would waste build time. Related backlog card: `milk-meter-and-parlour-software-integrations-for-per-cow-log`.

## What it touches

- New: `docs/spikes/smart-devices.md`, the finding.
- No app code. Card follow-ups are proposed in the finding and created by the planner.

## Approach

Research, not code. Cover all device classes, not only ear tags:

1. **Classes:** activity/heat and rumination monitors (ear tags, neck collars, leg pedometers), rumen boluses (temperature, pH), milk meters and parlour/robot software, walk-over weighers and scales, GPS/location trackers, virtual-fence collars, RFID/EID readers and wands (SINIIGA tag reading), and any other cattle device with a public or partner API.
2. **For each vendor/product:** what it measures; API availability (public REST, partner program, file export only, none) with a link to the docs; auth model; data freshness (push/webhook versus polling); cost or partner requirements; availability and distribution in **Mexico/LatAm** first, then the US/EU; dairy versus beef fit; small-herd fit (Smartbell ranches are typically under 150 cows).
3. **Mapping:** map each device's data to Smartbell's model (`docs/domain-model.md`): which events or tasks it would create or confirm (HEAT_OBSERVE, HEALTH_FOLLOWUP, milk cow logs, weight), and the gaps.
4. **Rank** with a short scorecard: API access × Mexico availability × data value × integration effort.
5. **Integration plan:** a generic device layer (device registry, assignment to an animal, readings ingest, mapping to events) with the first 1–2 vendors to connect. Sketch the follow-up cards with sizes. Name what needs a commercial conversation, which is the founder's job.

Cite sources with URLs. Mark anything unverified, for example "API mentioned in marketing but no public docs". Don't contact vendors or sign up for anything.

## Effort

S–M of research. Ends in a written finding, not a PR with code.

## Acceptance

- [x] `docs/spikes/smart-devices.md` lists at least 15 products across at least 5 device classes, each with its API status and a source link.
- [x] A ranked shortlist with the scorecard, plus a data-to-domain mapping for the top picks.
- [x] An integration plan with proposed follow-up cards (titles, sizes) and the vendor conversations the founder should start.
- [ ] The founder reads it and picks the first vendor(s). (human)

## Verify

- `grep -n "DEVICES_" app/api/smartbell/security/permissions.py`

## Findings (2026-12-22)

Written up in `docs/spikes/smart-devices.md`. Recommendation: **Cowmed** collars first, **Nedap** second, once Cowmed confirms API access and ranches confirm interest.

- **Audit:** the files this spec names exist and the premise holds. The `DEVICES_*` permissions are defined, but there are no device tables or routes.
- **Assumed:** products with no evidence of Mexican sales are marked "not confirmed" and score lowest on that factor. The follow-up cards are proposed in the finding, not created.
- **Learned:** `sync_animal` expires HEAT alerts the projection didn't ask for, so device signals need their own table.

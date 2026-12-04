---
id: abortion-flow
title: ID02 Abortion record
summary: Abortion branch of the calving flow: natural (Hormonal, Reabsorción embrionaria, Nutrición, Desconocido) or induced (accident, illness, intoxication, virus, bacteria, treatment) with cause and description.
---

# ID02 Abortion record

## Problem

Losses must be recorded to restart the cycle and feed culling/repro-problem reports.

## Why

Completes ID02.

**Depends on:** `calving-flow`.

## What it touches

`app/web/src/features/events/abortion/*`.

**Figma:** [M 2071-153698](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2071-153698), [W 2018-679236](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=2018-679236)
**Inventory:** event-flows.md 1.15, §3.3 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Before building, open every linked frame with the Figma MCP (`get_screenshot`; load the figma:figma-design-to-code skill before `get_design_context`). Use only components from `app/web/src/ui` and tokens from the design-system cards; Spanish copy goes in the es-MX i18n catalog. Build the mobile layout (<960px) and the web layout (≥960px) in the same route.
Per event-flows 1.15 (abortion branch). The API classifies by days since service (<42 → early embryonic death recorded as negative check, ≥260 → calving anticipado) and the UI explains the reclassification. Resulting state per domain-model §2 (ABIERTA, pending the memo answer).

## Audit (2026-12-03)

- Premise holds. `calving-flow` (#49) left "No, abortó" disabled for this card, and the launcher's Aborto said "Disponible pronto". The API already accepted ABORTION (kind, cause, illness for ENFERMEDAD) and `classify_loss` existed, but the class only came back in the response's `derived.loss`: the event was folded as an abortion whatever the days, and nothing stored or showed the class.
- Files named exist: `docs/design-inventory/event-flows.md` 1.15 D, `docs/domain-model.md` §3.9 and §7.6, `docs/reconciliation-v4.md` Q7. `features/events/abortion/` is new.

## Decisions (agreed with the orchestrator, 2026-12-03)

- **The event stays an ABORTION** for every loss, so the cause and description the user gave are kept. It is not rewritten into a PREGNANCY_CHECK (which would need a method nobody asked) or a CALVING (which would open a calf reminder).
- **The class is derived in the fold** (`repro._Fold.on_abortion`) from the service in force when she lost it, and exposed as `Projection.losses`. It is never stored, so it follows a service back-dated or edited later. `EventWritten.derived.loss` and the bitácora's `EventOut.loss` read it.
  - < `abortion_min_days` (42): early embryonic death, folded like a negative check (ABIERTA, next heat counted from that day). Not flagged while SERVIDA, since that is when it happens.
  - 42–259: abortion, as before (§7.6: ABIERTA, lactation unchanged). A loss of 42 days or more (abortion or calving anticipado) is still flagged when she was SERVIDA and never confirmed.
  - ≥ `abortion_max_days` (260): calving anticipado: new lactation, RECIEN_PARIDA, last calving = that day, no HEIFER_TO_REGISTER reminder.
  - An abortion of a cow that wasn't served or pregnant has no class (flagged, as before).
- **KPIs** (`domain/kpis.py`) read the same classes: an early embryonic death settles the service as not conceived (it is not a diagnosis, nobody checked her) and is not an abortion; a loss at 260 days or more counts as a calving for Partos, the calving interval, the first calving and the DIM that follow (domain-model §3.9 calls it a calving and says nothing against counting it).
- **Labels**: bitácora "Muerte embrionaria temprana" / "Aborto natural|inducido" / "Parto anticipado"; snackbar "Muerte embrionaria temprana registrada" / "Aborto registrado" / "Parto anticipado registrado". Copy names the animal by kind (vaca, vaquilla).

## Assumptions

- The launcher's Aborto stays window-free but is offered only while she is SERVIDA, GESTANTE or SECA ("Solo si está servida o gestante" otherwise), since the engine ignores and flags an abortion of an open cow.

- The form asks the abortion's date (Fecha del aborto, today by default, never later), which the frames don't draw: the class depends on it.
- The UI preview uses 42 and 260 as constants: they are seeded settings with no screen to change them. The API classifies with the stored settings and the UI shows what it returns.
- The history feed keeps the single `ABORTED` key; it is written at save time, so a class there could go stale.
- The induced causes are listed in one dropdown (Accidente preselected) rather than the frame's Accidente/Enfermedad radio pair, since event-flows 1.15 lists six induced causes.

## Effort

S.

## Acceptance

- [x] Natural and induced abortions record with cause; the cow's next heat window appears.
- [x] A loss at 30 days is recorded as early embryonic death with an explanation.
- [x] Matches the ID02 abortion frames (human). Checked by the owner on 2026-12-03.
- [x] Tests for the new code pass in CI.

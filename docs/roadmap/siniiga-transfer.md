---
id: siniiga-transfer
title: Transfer a SINIIGA when the seller hasn't recorded the sale
summary: A buyer whose number is refused because the seller still has the animal active can ask for it; the seller's ranch confirms the sale, which removes their animal and gives the buyer the number.
---

# Transfer a SINIIGA when the seller hasn't recorded the sale

## Problem

An animal keeps its SINIIGA for life, including after a sale. If the seller hasn't recorded the sale, the buyer's registration is refused and the buyer has no way forward.

## Why

Requested by the user on 2026-10-31. A buyer must never have to drop or change a valid number.

**Depends on:** `animal-api`, `siniiga-compliance`, `alert-engine`.

## What it touches

**API** (`app/api/smartbell`)
- `models/transfers.py` and migration `0020_siniiga_transfers.py`: the `siniiga_transfer_requests` table and two task kinds.
- `services/siniiga_transfers.py`, `routes/siniiga_transfers.py`, `schemas/siniiga_transfers.py`: `POST` and `GET /siniiga-transfers`, `POST /siniiga-transfers/{id}/confirm` and `/decline`.
- `services/animals.py`: the `siniiga_taken` refusal says when a request is possible; removals and SINIIGA edits settle open requests.
- `jobs/daily.py` escalates; `jobs/digest.py` with `notifications/siniiga_escalation.py` emails staff. `scripts/deploy.sh` gives the digest job `ADMIN_EMAILS`.

**Web** (`app/web/src`)
- `features/siniigaTransfers/`: the buyer's dialog and the seller's page (`/solicitudes-siniiga`).
- `AnimalForm.tsx` and the profile's **Cambiar SINIIGA** offer the dialog; `TaskDetailPage.tsx` links to Soporte.

**Inventory:** `docs/domain-model.md` §7.7. No Figma frame exists: reuse the existing form, modal and task components, and get the copy approved in the PR.

## Approach

Confirmed by the user on 2026-10-31.

When a number is refused because an ACTIVE animal holds it, the form offers "Compré este animal". The buyer enters the sale date (required) and a short note (optional), and is told their ranch name will be shared with the seller. The buyer's animal saves without the number and a request is created. The system finds the holder from the number, so the buyer never names the seller.

The holding ranch's owner gets a task showing the buyer's ranch name, the sale date, the note and their own animal. The buyer learns nothing about the seller, only whether the number was released.

- **Confirm:** records REMOVAL with VENTA_OTRO_RANCHO on the seller's animal, dated with the sale date, which the seller can correct, using the normal event path. The number goes on the buyer's animal.
- **Decline:** closes the request and tells the buyer to contact support.
- **No answer in 14 days:** the daily job marks the request ESCALATED, notifies support and tells the buyer. This matters because the buyer needs correct records for the authorities.

One open request per number, with a limit per ranch, so nobody can pester ranches or test numbers. Numbers retired by death or slaughter offer no request. Out of scope: the invoice a sale formally requires, which farmers issue outside Smartbell, and any price or document upload.

## Decisions and assumptions

Settled while building (2026-12-28). All are assumed, none was asked; the Planner accepted them:

- **Who answers:** only the seller's Dueño (`Permission.SINIIGA`, §7.8). The task is hidden from other members and closes only when the request is answered.
- **Also from the profile:** an animal already saved without a number can ask too, through the same endpoint.
- **The request follows the number.** If the seller records the sale the usual way, deletes the animal as an error or corrects its number, the buyer gets the number without a confirmation. If the seller records a death or a slaughter sale, the request ends DECLINED. If the buyer's animal is removed or gets another number, it ends CANCELLED and the seller's task goes away.
- **ESCALATED is still open:** the seller can answer late, and nobody else can ask for the number meanwhile.
- **Limits:** 20 requests per ranch in 30 days, whatever became of them. A ranch can't ask again for a number the same seller declined.
- **"Notifies support" is an email** to the `ADMIN_EMAILS` people who have a verified account, naming both ranches and their owners' contacts. The 06:00 digest job sends it, an hour after the 05:00 job escalates, because only that job has an email channel. With email off it logs an error and tries again the next day, and the 05:00 job logs one for as long as support hasn't been told, even where the digest job isn't deployed. The buyer's task doesn't claim Soporte knows: it asks them to write.
- **The buyer hears through a task**, and the "not released" and "no answer" ones link to Soporte on WhatsApp.
- **The buyer's ranch needs a name** — assumed (planner, 2026-12-29). While it is still "Mi rancho", the request form asks for "Nombre de tu rancho" (required, starts empty) and saves it as the ranch's name with the request, so the seller never reads "Mi rancho dice que lo compró". Only the Dueño and Administrador may rename a ranch, so other members aren't asked: their request still goes through, and the seller reads "Otro rancho dice que lo compró".
- **The buyer can infer** that some ranch has the number active, because the offer itself says so. Nothing identifies which.

## Effort

S.

## Acceptance

- [x] A buyer's request saves the animal without the number and creates one task for the holder's owner.
- [x] Confirming removes the seller's animal as VENTA_OTRO_RANCHO and gives the buyer the number, in one transaction.
- [x] Declining changes neither animal, and the buyer sees the support message.
- [x] The seller sees only the buyer's ranch name, sale date and note; the buyer sees nothing about the seller at any point (test).
- [x] The sale date is required, and it dates the seller's removal record.
- [x] A request unanswered after 14 days is ESCALATED, and support and the buyer are notified (test).
- [x] A second open request for a number is refused, and the per-ranch limit applies.
- [x] A retired number offers no request.
- [ ] Copy approved (human).
- [x] Tests for the new code pass in CI.

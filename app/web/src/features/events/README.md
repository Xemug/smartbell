# Event forms: the launcher and the wizard shell

Every event-flow card (heat, pregnancy check, calving, abortion, health, diet) builds on the
pieces here, so each flow only draws its own steps.

| Piece               | What it does                                                                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `EventLauncher.tsx` | The entries of one profile card (Reproducción or Salud), as a bottom sheet on phones and a modal on the web. Also `EventLauncherProvider`, mounted in the app shell.           |
| `EventWizard.tsx`   | The shell a flow runs in: a full-screen page on phones (<960px), a 534px modal on the web (≥960px). Owns the title, the "¿Descartar los cambios?" guard and the save.          |
| `useRecordEvent.ts` | The POST, the confirmation snackbar (event-flows 1.11, on phones too), the refresh of the animal, the lists and the potreros, and the "Falla de conexión" snackbar on failure. |
| `eventTypes.ts`     | Which entries each card offers and why one is disabled. Pure, unit-tested.                                                                                                     |
| `flows.tsx`         | The registry: one `EventFlow` per event kind.                                                                                                                                  |

![Phone: the heat prompt, full screen](./readme-mobile-wizard.png)
![Web: the reproduction launcher after a heat was recorded](./readme-web-launcher.png)

## Rules

- **Who gets what.** Registrar shows on the Reproducción and Salud cards of an active animal
  when the user has `EVENTS_RECORD`. Reproduction entries are for females; a bull gets the
  Salud card's entries only; a semen-only bull and a removed animal get none.
- **Windows.** Celo and Preñez are enabled only while today is inside the cow's
  `projection.next_heat` or `pregnancy_check` window ("está dentro de los días estimados").
  Parto is enabled whenever she has a `calving` window, before or after it too: an early or late
  calving is recorded as anticipado or retrasado. Otherwise the entry says when it opens ("Disponible a partir del 3 dic"), that
  it closed, or that she is outside the estimated days. Aborto has no window: it is open any
  day while she is served or pregnant (SERVIDA, GESTANTE, SECA), and says "Solo si está servida o
  gestante" otherwise.
- **Not built yet.** A kind with no registered flow says "Disponible pronto". The window
  reason wins over it, since it stays true once the flow lands.
- **Leaving.** With data entered, closing (×, Escape, a flow's Regresar) or leaving the page
  (a link, the phone's back gesture) asks first. Without data it just closes. Changing page
  closes any open launcher or form.
- **Potrero changes** stay on the profile's Potrero fact (Cambiar); they are not in the launcher.

## Adding a flow

1. Build the steps in `features/events/<kind>/`, as a component taking `EventFlowProps`.
   Use `ui/Wizard` for multi-step forms and one question per step for decision trees.
2. Call `setDirty(true)` as soon as the user enters something, and `record(body)` with the
   `EventCreate` body to save. Do not show snackbars or close yourself: the shell does both.
   A flow whose form also changes diet or potrero passes `record([event, ...changes])`: they
   are posted in order. Once the event is in, a failed change does not reopen the form (a retry
   could record the event twice): the save counts as done and the snackbar names what failed.
3. Register it in `EVENT_FLOWS` (`flows.tsx`) with its title key. The launcher entry turns on.

## From a task

`useEventLauncher().openEvent(animalId, kind, taskId?)` opens a flow directly and resolves
`true` once the event is recorded, so an automatic task can close itself, and `false` if the
user backed out. With a `taskId` the snackbar names the animal ("Vaca 00001: celo
registrado"), since no profile is behind it. The tasks home (`features/tasks`) opens it for the
automatic tasks in `TASK_EVENTS` (`taskList.ts`): heat and inseminate → HEAT, pregnancy check,
calving, treatment follow-up and diet change. `events.test.tsx` covers the launcher with a
stand-in task; `tasks/tasks.test.tsx` covers the home's side.

## Health flows

`health/` holds Enfermedad (two steps: the illness and its treatment, then the optional diet and
potrero changes), Accidente, Tratamiento médico and the treatment follow-up. The follow-up has no
launcher entry: the Seguimiento button on an illness or accident in the bitácora opens it while
the animal is sick. Every medicated event uses `treatment/TreatmentFields`, which this card owns.

## The diet change

`diet/DietChangeForm.tsx` (event-flows 1.7, mobile-core D5): step 1 asks the start date, the
reason and the new diet; step 2 the optional type, kg/day and cost/day the diet history shows.
It opens from the Salud card's Cambio de dieta and from the diet history's Registrar cambio de
dieta. The 120-DIM task should open it with `openEvent(animalId, 'DIET_CHANGE', taskId)`.

## The heat flow

`heat/` holds the heat decision tree (event-flows 1.13, mobile-core D8). `heatTree.ts` is the
tree, the "Paso N de M" counts and the HEAT payload of each outcome (pure, unit-tested);
`HeatFlow.tsx` draws one question per step and then the outcome's diagnosis form.

| Path                                                         | Outcome                 |
| ------------------------------------------------------------ | ----------------------- |
| No entró en celo                                             | ① `NOT_OBSERVED`        |
| Confirmar → limpio → no inseminada → en periodo de espera    | ② `VWP`                 |
| … → no en periodo de espera → warning "cada celo…" Entendido | ③ `NOT_INSEMINATED`     |
| Confirmar → sucio → con tratamiento (TreatmentFields)        | ④ `DIRTY_MEDICATED`     |
| Confirmar → sucio → sin tratamiento                          | ⑤ `DIRTY_NOT_MEDICATED` |
| Confirmar → limpio → inseminada (toro + IA o monta)          | ⑦ `INSEMINATED`         |

- Each form has Fecha diagnóstico (today, never later) and an optional, prefilled Descripción.
- The prompt says her estimated heat days and that recording a heat works out the next ones.
- ⑦'s bull picker (`BullPicker.tsx`) searches the ranch's bulls; Agregar toro registers one
  inline and comes back with him picked. A semen-only bull serves by IA only (the API refuses a
  MONTA with him).
- ④ uses `treatment/TreatmentFields`, owned by health-flows.

## The calving flow

`calving/CalvingFlow.tsx` (event-flows 1.15, mobile-core D10), titled "Registro de parto" on
both layouts: confirm (Regresar shows the "Entendido" reminder), "¿El parto fue exitoso?", the
date and description with the read-only diagnosis, then the calf on `AnimalForm` prefilled with
dam = this cow, sire = `projection.service_bull_id`, birth date = the calving date. The timing
label previews the API's rule (`calving.ts`); the API computes the one it stores. "Registrar
después" saves `calf_registered: false`: the API opens a HEIFER_TO_REGISTER task and the profile
shows one banner per unregistered calving (`projection.pending_calvings`), each linking to
`/vacas/nueva?madre=<id>&parto=<date>`. Registering a calf with that dam within 7 days of a
calving links it to the closest one and clears that reminder only. A calving's event detail
names its calf, linked to her profile. The calf is saved before the calving,
so the shell can't be closed while it saves; if the calving save then fails and is given up on,
recording the calving again links that calf instead of opening a reminder. "No, abortó" goes on to
the abortion form below.

## The abortion flow

`abortion/` (event-flows 1.15 D), titled "Registro de aborto" from the Reproducción card's Aborto
and kept inside "Registro de parto" after "No, abortó" (Regresar goes back to that question).
`AbortionFields` asks the date, Natural or Inducido, the cause (Inducido preselects Accidente),
the illness when the cause is Enfermedad, and a description prefilled from the cause. "Registrar
aborto" stays off until the cause, and for an illness the illness, are chosen.

The event is always an ABORTION. The API classifies it by the days since the service in force
(domain-model §3.9): before 42 days an early embryonic death, read as a negative check; from 260
days a calving anticipado (a new lactation, no calf reminder); otherwise an abortion (ABIERTA).
The class is worked out in the fold, so it follows a service edited later. `previewLoss`
(`abortion.ts`) shows the same rule under the date with an explanation; the snackbar and the
bitácora use the class the API returns (`derived.loss`, `EventOut.loss`).

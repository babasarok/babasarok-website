# Audit log

Records who changed what in the catalog, and when, on dashboard page
"Változásnapló". Design/trade-offs:
[ADR 0027](../adr/0027-audit-activity-log.md).

## Requirements

### What is recorded

- One audit row per logical catalog action: material create/update/delete
  (including edits changing no variant-relevant field, e.g. subtitle); product
  definition create/update/delete; each definition sync job's outcome; native
  product create/update/delete; promotion create/update.
- Row carries time; entity type and business key (material slug, definition
  product id, native product id, promotion id); action; optional human summary
  (name where known); source (`admin`, `sync` or `system`).
- Promotion entity type names its kind at save: `set-promotion` (set condition
  + action), `coupon-promotion` (coupon code), `other-promotion` (anything else,
  e.g. free shipping). Coupon summary: `<név> (<KÓD>)`.

- **Scenario: Label-only material edit** — WHEN owner changes only a material
  subtitle → `updated` material row keyed by slug recorded, though no sync
  follows.
- **Scenario: One row per action, not per variant** — WHEN a definition save
  syncs hundreds of variants → one definition `updated` row + one `synced` (or
  `sync-failed`) job row; no variant rows.
- **Scenario: Promotion kinds** — WHEN owner saves a set promotion, one with a
  coupon code and one with neither → each gets one row typed `set-promotion`,
  `coupon-promotion`, `other-promotion`.
- **Scenario: Rejected saves are not recorded** — WHEN a save is refused
  (thrown error or `ErrorResult`) → no audit row.

### What changed

- Every `updated` row carries structured `details`: one entry per changed field
  with Hungarian field label and previous/new value (`from`/`to`, null when
  added/removed). `created`/`deleted` rows carry none.
- Values are display-ready strings, truncated so one save cannot flood the log.

- **Scenario: Stock-form rename** — WHEN owner renames a product on stock
  product form → its `updated` row lists `Név: <régi> → <új>` (per language)
  and summary is the new name; re-enqueued sync reports the variant rename as
  the `synced` row's details.
- **Scenario: Definition save** — WHEN a definition save changes base price
  and a field's price → its `updated` row lists both changes with old/new
  values, nothing for unchanged fields.
- **Scenario: Sync outcome** — WHEN a sync job applies a drift (SKU, name or
  price) → `synced` row details list changes; no-op sync has no details; failed
  sync records error message.
- **Scenario: A language's first save** — WHEN a save adds a language row to a
  product's translations → details list each filled field of the new language
  with value (`Fordítás / <nyelv> / <mező>: — → <érték>`), not one opaque line.
- **Scenario: Material edit** — WHEN a material's labels, subtitle,
  description, thumbnail or colors change → its `updated` row lists changes
  keyed by language and color.
- **Scenario: Set promotion edit** — WHEN a set promotion's members, amount,
  enabled state or name change → its `updated` row lists changes, members named
  by product names.
- **Scenario: Coupon promotion edit** — WHEN a coupon promotion's name, enabled
  state, code, start/end date, usage limits, conditions or actions change → its
  `updated` row lists changes (`Név`, `Engedélyezve`, `Kuponkód`, `Kezdete`,
  `Vége`, `Felhasználási korlát`, `Ügyfelenkénti korlát`, `Feltételek`,
  `Műveletek`; stock percentage action reads `rendelés −10%`).

### Attribution

- Attribute each row to the acting admin (user id + login) when the action ran
  on an authenticated admin request.
- SHALL NOT attribute a row to a user who did not cause it.

- **Scenario: Sync outcome carries the enqueuing admin** — WHEN an admin saves
  a definition and the worker later syncs → outcome row has source `sync` and
  saving admin as actor, though worker context has no user.
- **Scenario: System actions** — WHEN an action runs without a user (e.g. sync
  re-queued at worker startup) → row has no actor and source `sync` or `system`.

### Failure isolation

SHALL NOT fail or roll back a catalog write because its audit row could not be
written; log the failure.

### Dashboard page

- Rows newest first on "Változásnapló" under catalog navigation; readable with
  catalog-read permission; paged 50; filterable by entity type, source and date
  range (end date inclusive, local days).
- Each row's Részletek column shows summary and changed fields with old/new
  values.

- **Scenario: Filtering by entity type** — WHEN owner selects "Termékdefiníció"
  → only product definition rows listed.
- **Scenario: Telling promotions apart** — WHEN owner filters by
  "Szett-kedvezmény", "Kuponkód" or "Egyéb kedvezmény" → only that kind's
  promotion rows listed, each row's entity column naming its kind.

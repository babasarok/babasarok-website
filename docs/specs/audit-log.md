# Audit log

Records who changed what in the catalog, and when, on the dashboard page
"Változásnapló". Architecture and trade-offs:
[ADR 0027](../adr/0027-audit-activity-log.md).

## Requirements

### What is recorded

The system SHALL record one audit row per logical catalog action: material
create/update/delete (including edits changing no variant-relevant field, e.g.
a subtitle), product definition create/update/delete, each definition sync
job's outcome, native product create/update/delete, and promotion
create/update. Each row carries the time, entity type and business key
(material slug, definition product id, native product id, promotion id), the
action, an optional human summary (a name where known) and its source
(`admin`, `sync` or `system`). Promotion entity types name the kind at save:
`set-promotion` (set condition and action), `coupon-promotion` (a coupon
code) or `other-promotion` (anything else, e.g. free shipping); a coupon
promotion's summary is `<név> (<KÓD>)`.

- **Scenario: Label-only material edit**
  - WHEN the owner changes only a material's subtitle
  - THEN an `updated` material row keyed by the slug is recorded, although no
    product sync follows
- **Scenario: One row per action, not per variant**
  - WHEN a definition save syncs hundreds of variants
  - THEN the log holds one definition `updated` row and one `synced` (or
    `sync-failed`) row for the job — no variant rows
- **Scenario: Promotion kinds**
  - WHEN the owner saves a set promotion, one with a coupon code and one with
    neither
  - THEN each gets one row typed `set-promotion`, `coupon-promotion` and
    `other-promotion` respectively
- **Scenario: Rejected saves are not recorded**
  - WHEN a save is refused (a thrown error or an `ErrorResult`)
  - THEN no audit row is recorded

### What changed

Every `updated` row SHALL carry its change as structured `details`: one entry
per changed field with a Hungarian label and previous/new value (`from`/`to`,
null when added or removed). `created` and `deleted` rows carry no details.
Values are display-ready strings, truncated so one save cannot flood the log.

- **Scenario: Stock-form rename**
  - WHEN the owner renames a product on the stock product form
  - THEN its `updated` row lists `Név: <régi> → <új>` (per language) with the
    new name as summary; the re-enqueued sync reports the variant's rename as
    the `synced` row's details
- **Scenario: Definition save**
  - WHEN a definition save changes the base price and a field's price
  - THEN its `updated` row lists both changes with old and new values, and
    nothing for unchanged fields
- **Scenario: Sync outcome**
  - WHEN a sync job applies a drift (SKU, name or price)
  - THEN the `synced` row's details list what it changed; a no-op sync has no
    details, and a failed sync records the error message
- **Scenario: A language's first save**
  - WHEN a save adds a language row to a product's translations
  - THEN details list each filled field of the new language with its value
    (`Fordítás / <nyelv> / <mező>: — → <érték>`), not one opaque line
- **Scenario: Material edit**
  - WHEN a material's labels, subtitle, description, thumbnail or colors change
  - THEN its `updated` row lists the changes keyed by language and color
- **Scenario: Set promotion edit**
  - WHEN a set promotion's members, amount, enabled state or name change
  - THEN its `updated` row lists the changes, members named by product name
- **Scenario: Coupon promotion edit**
  - WHEN a coupon promotion's name, enabled state, code, start or end date,
    usage limits, conditions or actions change
  - THEN its `updated` row lists the changes (`Név`, `Engedélyezve`,
    `Kuponkód`, `Kezdete`, `Vége`, `Felhasználási korlát`, `Ügyfelenkénti
    korlát`, `Feltételek`, `Műveletek`; the stock percentage action reads
    `rendelés −10%`)

### Attribution

The system SHALL attribute each row to the acting admin (user id and login)
when the action ran on an authenticated admin request, and SHALL NOT attribute
a row to a user who did not cause it.

- **Scenario: Sync outcome carries the enqueuing admin**
  - WHEN an admin saves a definition and the worker later syncs it
  - THEN the outcome row has source `sync` and the saving admin as actor,
    although the worker's own context has no user
- **Scenario: System actions**
  - WHEN an action runs without a user (e.g. sync re-queued at worker startup)
  - THEN the row has no actor and source `sync` or `system`

### Failure isolation

The system SHALL NOT fail or roll back a catalog write because its audit row
could not be written; the failure is logged instead.

### Dashboard page

The system SHALL list rows newest first on "Változásnapló" under catalog
navigation, readable with catalog-read permission, paged 50 at a time,
filterable by entity type, source and a date range whose end date is inclusive
(local days). Each row's Részletek column SHALL show the summary and changed
fields with old and new values.

- **Scenario: Filtering by entity type**
  - WHEN the owner selects "Termékdefiníció"
  - THEN only product definition rows are listed
- **Scenario: Telling promotions apart**
  - WHEN the owner filters by "Szett-kedvezmény", "Kuponkód" or "Egyéb
    kedvezmény"
  - THEN only that kind's promotion rows are listed, each row's entity column
    naming its kind

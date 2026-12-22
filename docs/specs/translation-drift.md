# Translation drift

Surfaces catalog translation health on dashboard page "Fordítások" under catalog
navigation: text with no value in a translation language, and Hungarian text
changed after its translation last touched. Hungarian (`hu`) = source language
([catalog translations](../agents/catalog-translations.md)); translation languages
= shared language list's others (`backend/src/shared/languages.ts`: English `en`,
Slovak `sk`). Page's language picker selects language missing-translation list
scans + its fixes write. Backend plugin:
`backend/src/plugins/translation-drift/`; dashboard:
`backend/src/dashboard/translation-drift/`.

## Missing translations

For requested translation language, report every translatable catalog field whose
Hungarian value non-empty and whose value in that language missing/blank as gap
row carrying entity type, business key, display label, field, Hungarian text.
Scanned entities/fields: Product (name, description, translation custom fields
`shortDescription`, `tagline`); Material (label, subtitle, description) + colors
(label); product definition (every localized text object in definition JSON);
ShippingMethod (name, description); Promotion (name, description); Collection
(name, description); Facet + FacetValue (name). Soft-deleted products, shipping
methods, promotions not scanned. Page readable with catalog-read permission, paged
50, filterable by entity type. Language outside translation languages refused.

- **Scenario: Languages are listed independently** — WHEN product has Slovak name
  but no English one → name gap in English list, not Slovak.
- **Scenario: English row missing entirely** — WHEN product has no `en`
  translation row → name + description (+ non-empty custom fields) reported gaps,
  not silently skipped.
- **Scenario: Empty Hungarian source** — WHEN material has no Hungarian
  description → description not reported — nothing to translate.
- **Scenario: Definition text** — WHEN definition field's label carries only `hu`
  → gap row identifies text by JSON path inside definition + shows Hungarian text.
- **Scenario: No gaps** — WHEN every scanned field has English value → empty
  state, not zero rows of noise.

## Fixing a gap

One mutation `setTranslation` writes single translated field of single entity
through owning entity's service, so audit rows + variant re-sync fire as on
dashboard save. Write impossible for source language (`hu`), language outside
translation languages, empty value, or unknown entity type/field. When entity has
no translation row for target language yet, only name field writable (creates row);
other fields writable once row exists; created row seeds slugged entities' slug
from Hungarian row. Material write wholesale → mutation carries full stored state
(labels, colors with appearances + translations) with only target text changed.
Definition write patches localized text at gap JSON path; refuses when Hungarian
source at that path differs from value gap row listed. Saved numeric ids passed to
entity services as numbers — string id defeats TypeORM update matching, turning
save into duplicate insert.

- **Scenario: Name-first row creation** — WHEN owner fixes product's English
  description while product has no English row → write refused with message to
  translate name first.
- **Scenario: Wholesale material write** — WHEN owner fixes material color's
  English label → material's other colors, appearances, existing Hungarian labels
  survive write.
- **Scenario: Definition text moved on** — WHEN Hungarian source at gap path
  changed since page load → write refused; page must reload.
- **Scenario: The fix follows the normal write path** — WHEN owner fixes product's
  English name → `updated` product audit row recorded; variant re-sync re-enqueued,
  as stock-form save.

## Drift detection (audit-based)

Derive stale-translation warnings from audit log: for each audited entity (material,
product, product definition, set promotion) + translatable field, when last audit
row changing Hungarian value newer than last row changing translation's language,
translation presumed drifted. Warnings cover every translation language at once;
each row names its language. Warning rows show what Hungarian changed from + to,
and translation as of last recorded change; fixable inline via same `setTranslation`
mutation — definition fixes carry Hungarian value shown on warning as expected
source. Save touching both languages in one go = one change for both sides → no
drift; neither do `created`/`synced`/`deleted` rows, detail-less rows, or fields
audit labels don't break down per language. When new Hungarian text equals recorded
translation, texts identical, nothing reported.

Heuristic reads audit log's display-ready details, inheriting limits: values
truncated at 160 chars (equality compares truncated forms); save lists ≤20 details
(further fields silently untracked); whole-array suggestion edits carry no
per-language breakdown; entities whose audit coverage records only Hungarian name
(set promotions) or no audit coverage (shipping methods, collections, facets)
can't show drift warnings — gap rows cover them instead.

- **Scenario: Hungarian renamed after translation** — WHEN owner renames product in
  Hungarian and later in English → no drift for name (English change later).
- **Scenario: Hungarian renamed only** — WHEN owner renames product in Hungarian
  only → name reported as drift warning.
- **Scenario: The fix follows the normal write path** — WHEN owner fixes drifted
  translation inline → write records audit row; warning disappears.

## False positives

Owner SHALL be able to mark drift warning as false positive ("Álriasztás").
Dismissal stores audit entry that triggered warning, field, language: warning stays
hidden until newer Hungarian change to same field, which raises it again. Repeated
dismissals update stored entry.

- **Scenario: Dismissed warning resurfaces** — WHEN dismissed drift warning's field
  changed in Hungarian again → new warning appears for new change.
- **Scenario: Dismissal survives other saves** — WHEN other fields of same entity
  changed after dismissal → dismissed warning stays hidden.

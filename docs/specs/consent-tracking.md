# Consent-gated tracking

Visitors choose whether measurement tools run: **analytics** (GA4 via Google Tag
Manager) and **marketing** (Google Ads conversion + Meta Pixel). No measurement
script is in the initial document; each purpose loads only after explicit
consent, stored per browser.

## Requirements

### Consent banner

- Banner on every page until the visitor chooses.
- Offers **Összes elfogadása** (accept all) and **Beállítások** (open settings);
  no direct reject on banner.
- Choice stored in `localStorage` key `dataProtectionConsent` as
  `{ analytics: boolean, marketing: boolean, at: ISO timestamp }`.
- Pre-split value (`{ marketing, at }`, no `analytics`) migrates by treating
  `analytics` as stored `marketing`.
- Absent, malformed or unreadable value = "no decision".

### Settings dialog

- **Beállítások** opens dialog listing cookie categories: locked _necessary_
  (always on; stores consent), _analytics_ toggle, _marketing_ toggle — each
  with expandable per-cookie table (name, domain, lifetime).
- Offers **Mindent elutasít** (reject all) and **Beállítások mentése** (save
  toggles); saving shows "Beállítások mentve".

- **Scenario: First visit** — WHEN visitor with no stored decision opens any
  page → consent banner shown.
- **Scenario: Accept all** — WHEN visitor clicks "Összes elfogadása" → both
  purposes stored consented; GTM container and Meta Pixel start loading
  immediately on current page; banner closes.
- **Scenario: Reject all** — WHEN visitor opens settings and clicks "Mindent
  elutasít" → both purposes stored not consented; nothing loads; banner stays
  closed on later pages.
- **Scenario: Save a custom choice** — WHEN visitor sets toggles and clicks
  "Beállítások mentése" → choice stored; confirmation shown; trackers load (or
  page reloads if a loaded tracker is withdrawn) to match it.
- **Scenario: Storage unavailable** — WHEN `localStorage` unavailable (e.g.
  private mode) → choice applies to current page load only; no error shown.

### Changing the decision

Privacy page (`/adatvedelem`) offers a button re-opening the consent banner.

- **Scenario: Withdrawal** — WHEN a consenting visitor withdraws a purpose via
  reopened settings → page reloads once to unload the loaded tracker; banner
  does not re-open after reload.
- **Scenario: Accept after rejection** — WHEN a visitor who rejected a purpose
  consents via reopened settings → tracker starts loading without reload.

### Gated loading

- Load GTM container (`gtm.js`) only when `analytics || marketing`; Meta Pixel
  (`fbevents.js`) only when `marketing`; each at most once per page load.
- On load push `consent: { analytics: boolean, marketing: boolean }` to the
  data layer so GTM tags can gate on it.
- One build serves both shop domains: Meta pixel id picked by hostname —
  `bellacot.eu` gets its own pixel; every other hostname (incl. babasarok.net
  and previews) gets babasarok.net's pixel. GTM container (GA4, Google Ads
  conversion) is shared.
- **GTM container requirement (external):** GA4 tag fires only when
  `consent.analytics` is true; Google Ads conversion tag only when
  `consent.marketing` is true (e.g. data-layer variables in triggers). Until
  configured, GA4 + Google Ads conversion run together whenever container loads.
- Keep `virtualPageview` data-layer push (carrying consent states) on every
  client-side (`astro:after-swap`) navigation so GA4 pageviews cover soft
  navigations.

- **Scenario: No consent, no requests** — WHEN visitor without consent browses
  → no request to `googletagmanager.com`, `connect.facebook.net` or
  `www.facebook.com`.
- **Scenario: Consent across client-side navigations** — WHEN consenting
  visitor navigates via client-side router → trackers keep running;
  `virtualPageview` pushed per navigation.

### Conversion events

- On backend accepting an order submission: push Google Ads conversion into
  data layer (order total in HUF + submission's transaction identifier, see
  order-submission spec).
- Send Meta `Purchase` event with same total (`currency: "HUF"`, `value`,
  `num_items`) when pixel loaded.

- **Scenario: Purchase event without a loaded pixel** — WHEN submission
  succeeds but Meta Pixel never loaded (no consent or blocked) → no `Purchase`
  event; submission succeeds regardless.
- **Scenario: Submission failure** — WHEN backend rejects submission → no
  conversion event recorded.

### Privacy page content

- Privacy page body renders from `adatvedelem` CMS collection.
- Section 1 (data controller's address, phone, email) renders from site config
  so contact page, footer and privacy notice share one source.

- **Scenario: Address change in the CMS** — WHEN editor updates site address in
  Tina → privacy page section 1 shows new address on next build without content
  edit.

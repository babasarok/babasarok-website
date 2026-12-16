# Tracking on this website

What this website records about its visitors, which companies receive it, and
when. Written for customers and marketing colleagues — no technical background
needed. Normative behavior lives in
[docs/specs/consent-tracking.md](specs/consent-tracking.md).

## The short version

- **Consent first:** no tracking script loads until you choose in the cookie
  consent banner (`ConsentBanner.svelte`). You can accept all, reject all, or
  toggle **analytics** (GA4 via Google Tag Manager) and **marketing** (Google
  Ads + Meta Pixel) separately.
- **Browsing:** once you consent, page views are reported to Google and/or Meta
  (Facebook) according to your choice. Nothing you type anywhere on the site is
  included.
- **Ordering:** when you submit an order, Google and Meta are told that a
  purchase happened, along with the order total, currency and item breakdown —
  only if you consented to marketing. For Meta, both the browser Pixel and our
  server (Meta Conversions API) report the purchase with a shared order code for
  deduplication, including your Meta browser/click identifiers (`_fbp`/`_fbc`),
  browser `User-Agent`, and a one-way SHA-256 hash of your email address.
- **Your order itself** (name, email, phone, delivery method and address,
  message, items, total) is stored in our own order system (Vendure).
- We don't run our own analytics software; tracking is handled by Google Tag
  Manager, the Meta (Facebook) Pixel, and the server-side Meta Conversions API,
  gated by `src/lib/tracking.ts`.

## Who receives what

| Recipient                   | What they receive                                                                                                                                                                                                                                      | When                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Google (Google Ads / GA4)   | Page views (`PageView` / `virtualPageview`); on an order: a `conversion` event with the order total and standard ad identifiers, plus form begin/submit signals                                                                                        | Every page (with consent); on a submitted order (marketing)             |
| Meta (Facebook)             | Page views (`PageView`), funnel events (`ViewContent`, `AddToCart`, `InitiateCheckout`, `AddPaymentInfo`); on an order: browser + server `Purchase` events with item breakdown, currency, total, `_fbp`/`_fbc`, `User-Agent`, and SHA-256 hashed email | Every page / funnel step (with marketing consent); on a submitted order |
| Google & Meta (form events) | How the order form is built — button text, field labels (e.g. `Név *`, `Email cím *`, `Telefonszám`) and input types — but never what anyone typed                                                                                                     | Automatically, around the order form (with consent)                     |
| Us (Vendure order system)   | The full order: name, email, phone, delivery method and address, message, per-item breakdown, total, plus an order reference that lets us match the order with its ad conversion                                                                       | Only when you submit an order                                           |

## Cookies set by tracking

- Meta's `fbp` cookie — identifies your browser to Facebook (marketing consent).
- Google Ads / Analytics cookies: `auid`, `gcl_ctr`, and `_ga_*` cookies
  (analytics / marketing consent).

On the live site these are real, per-visitor identifiers, which lets Google and
Meta match your visit across other websites. (On a developer's local test copy
they are dummy values.)

## Privacy in short

- Your personal data (name, email, phone, delivery address) goes only to our
  own order system, where we store it — never to Google or Meta.
- Tracking events never contain what you typed into forms — at most the form's
  structure: button text, field labels and input types.
- Order-related tracking only fires when an order form is submitted with valid
  data and marketing consent is granted; normal browsing sends nothing beyond
  the page view.
- Besides the events we send, Google and Meta also collect data through their
  own tools on their own terms; their privacy policies apply.
- A consent banner asks for permission before loading any tracking script. Your
  choice is saved in your browser (`localStorage` under `dataProtectionConsent`)
  and can be changed or withdrawn any time on the privacy page (`/adatvedelem`).

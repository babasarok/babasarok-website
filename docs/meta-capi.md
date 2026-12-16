# Meta Conversions API — grounding document for issue #135

Last verified: 2026-12-13

Grounds the implementation plan for [issue #135](https://github.com/babasarok/babasarok-website/issues/135)
(server-side Conversions-API Purchase on payment confirmation, handle storage, dedupe, funnel
events) against Meta's official documentation at developers.facebook.com, in the same spirit as
[docs/barion-api.md](barion-api.md).

**How this was verified.** Three parallel verification passes on 2026-12-13, all against Meta
primary sources (developers.facebook.com) plus npm for the SDK landscape — 29 content pages
total. 27 were fetched live; 2 Wayback snapshots cover one 2021 advanced-matching doc revision
and one login-gated Help Center article (noted inline). Meta's Business Help Center is
login-gated in live and archived captures, so Help-Center facts are cited via snapshots or
marked unverified. Meta is migrating doc URLs from `/docs/marketing-api/...` to
`/documentation/ads-commerce/...`; the URLs cited are the ones fetched and resolve today
(sections 1–3: 9 live pages; 4–6: 8 live + 2 archived; 7–9: 10 live). Any point not stated by a
primary source is marked **unverified** rather than guessed.

- [1. Conversions API event contract](#1-conversions-api-event-contract)
- [2. user_data hashing and normalization](#2-user_data-hashing-and-normalization)
- [3. Deduplication](#3-deduplication)
- [4. Meta Pixel advanced matching](#4-meta-pixel-advanced-matching)
- [5. The _fbp and _fbc cookie formats](#5-the-_fbp-and-_fbc-cookie-formats)
- [6. Test and verification tooling](#6-test-and-verification-tooling)
- [7. Authentication and setup](#7-authentication-and-setup)
- [8. Rate limits and error handling](#8-rate-limits-and-error-handling)
- [9. Official SDK landscape (Node.js)](#9-official-sdk-landscape-nodejs)
- [10. Implications for issue #135](#10-implications-for-issue-135)

## 1. Conversions API event contract

**Endpoint.** Events are sent as a `POST` to the `/events` edge of a pixel: `https://graph.facebook.com/{API_VERSION}/{PIXEL_ID}/events?access_token={TOKEN}` ([Using the API](https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api)). The current Graph API version is **v27.0** (introduced November 4, 2026); the CAPI example request on the same page uses `https://graph.facebook.com/v27.0/<PIXEL_ID>/events`, and the version table lists v27.0 as latest ([Graph API changelog](https://developers.facebook.com/docs/graph-api/changelog)). The Conversions API is built on the Marketing API/Graph API, and every version is supported for at least two years ([Using the API](https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api)).

**Request body.** Top-level parameters are `data` (**required**, an array of server event objects) and `test_event_code` (optional, Test Events tool only; must be removed for production) ([Parameters — Main Body](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/main-body), [Using the API](https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api)).

**Fields of each event object in `data`** ([Server Event Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/server-event)):

| Field              | Required?                                           | Notes                                                                                                                                                                                                                                                                 |
| ------------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event_name`       | Required                                            | Standard or custom event name; used with `event_id` for deduplication.                                                                                                                                                                                                |
| `event_time`       | Required                                            | Unix timestamp **in seconds** (integer) of when the event actually occurred; must be sent in the **GMT timezone**. May be up to **7 days in the past**; if any event in the request has an older `event_time`, the entire request errors and no events are processed. |
| `event_id`         | Optional (recommended)                              | Any unique advertiser-chosen string; used with `event_name` for deduplication. Order number or transaction ID are suggested values.                                                                                                                                   |
| `event_source_url` | Optional generally; **required for website events** | Browser URL where the event happened; should match the verified domain.                                                                                                                                                                                               |
| `action_source`    | Required                                            | Enum, see below. You agree it is accurate to the best of your knowledge.                                                                                                                                                                                              |
| `user_data`        | Required                                            | Map of customer information parameters (see section 2).                                                                                                                                                                                                               |
| `custom_data`      | Optional                                            | Map of additional business data (see below).                                                                                                                                                                                                                          |

Other optional event fields: `data_processing_options` / `_country` / `_state` (Limited Data Use, `LDU`), `referrer_url`, `original_event_data` (for delayed events), `customer_segmentation`; `app_data` (with `extinfo`) is required for app events ([Server Event Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/server-event)).

**`action_source` allowed values** ([Server Event Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/server-event)): `email`, `website`, `app`, `phone_call`, `chat`, `physical_store`, `system_generated`, `business_messaging`, `other`. For a website pixel the relevant value is **`website`** (all the example website payloads on the CAPI pages use it). Website events additionally require `event_source_url`, `client_user_agent` and `action_source`; non-web events require only `action_source` ([Parameters overview](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters)).

**`custom_data` fields relevant to e-commerce purchases** ([Standard Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/custom-data)):

- `currency` — **required for purchase events**; valid ISO 4217 three-digit code.
- `value` — **required for purchase events** (and any value-optimized events); numeric monetary amount.
- `content_type` — `product` or `product_group` (`product` if the keys you send represent products; `product_group` for keys representing product groups, i.e. variations of identical products).
- `content_ids` — content IDs associated with the event, e.g. product SKUs.
- `contents` — a list of JSON objects with product info; available fields: `id`, `quantity`, `item_price`, `delivery_category`.
- `num_items` — number of items the user tries to buy; **use only with `InitiateCheckout` events** (not Purchase).
- `order_id` — the order ID for the transaction, as a string.
- (Also e-commerce relevant: `delivery_category` — `in_store`, `curbside`, `home_delivery` — optional for purchase events; `predicted_ltv`, `net_revenue`.)

**Limits and batching** ([Using the API](https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api)):

- Up to **1,000 events** per request in `data`. The only stated limitation; there is no specific Conversions API rate limit — calls count as Marketing API calls and are excluded from Graph API throttling. A byte-size/payload-size limit is **unverified** (not stated on any fetched current page).
- Recommended practice: send events as soon as they occur, ideally within an hour.
- Batched sends make retries safe when events carry `event_id`: if the same `event_id` + `event_name` is received more than once, only the first copy is kept; if a batch contains invalid events, valid events are still accepted and resending the whole batch drops already-stored events as duplicates.

## 2. `user_data` hashing and normalization

Meta does not accept unhashed Contact Information unless noted; the Business SDK hashes automatically ([Customer Information Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters)). Hashing is **SHA-256** — the docs' normalization examples give "Expected SHA256 output" per field ([Customer Information Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters)).

**Hashing required:** `em` (email), `ph` (phone), `fn` (first name), `ln` (last name), `ge` (gender), `db` (date of birth), `ct` (city), `st` (state), `zp` (zip), `country`.
**Hashing recommended:** `external_id`.
**Do not hash (sent raw):** `client_ip_address` (must _never_ be hashed; valid IPv4/IPv6, IPv6 preferable), `client_user_agent` (required for website events), `fbc`, `fbp`, `subscription_id`, `fb_login_id`, `lead_id`, `anon_id`, `madid`, `page_id`, `page_scoped_user_id`, `ctwa_clid`, `ig_account_id`, `ig_sid` ([Customer Information Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters), [Parameters overview](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters)).

**Normalization rules per field** (all from the normalization table in [Customer Information Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters); values are normalized first, then SHA-256 hashed):

| Field               | Rule                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `em`                | Trim leading/trailing spaces; convert all characters to lowercase. `John_Smith@gmail.com` → `john_smith@gmail.com`.                                                 |
| `ph`                | Remove symbols, letters, and leading zeros; **must include country code** (e.g. `1` for US), even if all data is from one country. `(650)555-1212` → `16505551212`. |
| `fn` / `ln`         | Roman alphabet a–z recommended; lowercase only, no punctuation; special characters must be UTF-8 encoded. `Mary` → `mary`; `Valéry` → `valéry`.                     |
| `db`                | `YYYYMMDD` (year 1900–current, `MM` 01–12, `DD` 01–31), with or without punctuation in input. `2/16/1997` → `19970216`.                                             |
| `ge`                | Lowercase initial only: `f` / `m`.                                                                                                                                  |
| `ct`                | Lowercase, no punctuation, no special characters, no spaces (`newyork`); UTF-8 for special characters.                                                              |
| `st`                | US: 2-character ANSI abbreviation code in lowercase (`az`, `ca`); outside US: lowercase, no punctuation/special characters/spaces.                                  |
| `zp`                | Lowercase, no spaces, no dash; only the first 5 digits for US zips; area+district+sector format for UK (`m11ae`).                                                   |
| `country`           | Lowercase 2-letter ISO 3166-1 alpha-2 code (`us`); always include it even for a single country.                                                                     |
| `external_id`       | Any unique advertiser ID; hashing recommended; format must be consistent across channels.                                                                           |
| `client_ip_address` | Raw valid IPv4/IPv6, no spaces, never hashed.                                                                                                                       |
| `fbc`               | Raw; format `fb.${subdomain_index}.${creation_time}.${fbclid}`.                                                                                                     |
| `fbp`               | Raw; format `fb.${subdomain_index}.${creation_time}.${random_number}`.                                                                                              |

You must provide at least one of the `user_data` parameters with correct formatting; a downloadable CSV of normalized/hashed examples is offered on the page ([Customer Information Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters)). The same set of customer information parameters should be applied consistently on browser and server sides (Pixel Advanced Matching is the browser counterpart).

**`external_id` semantics** ([External ID](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/external-id)):

- A string representing a user in the advertiser's own system (user IDs, loyalty IDs, external cookie IDs); one or more can be sent per event; Meta tries to match it to a person on Facebook.
- First-party identifier across channels: sendable via Pixel, Conversions API and Offline Conversions API, and **must be identical across channels** for the same user (Pixel `123` ⇒ CAPI `123`).
- Once an `external_id` is matched to a person (e.g. via hashed email on a Pixel event), later events may carry only the `external_id` and Meta reuses the established mapping — i.e. it supports cross-channel/cross-device matching without re-sending PII. Matches expire periodically; refresh them as frequently as possible.
- If an event has `fbp` but no `external_id`, Meta uses `fbp` as the external ID; if both are present, `external_id` is favored. "If you are able to add external_ids in your events, you should always do so."
- In a redundant Pixel+CAPI setup, consistent `external_id` (and/or `fbp`) is itself one of the documented deduplication keys (see section 3).

## 3. Deduplication

Source unless noted: [Handling Duplicate Pixel and Conversions API Events](https://developers.facebook.com/docs/marketing-api/conversions-api/deduplicate-pixel-and-server-events).

**Two documented methods.** (1) `event_id` + `event_name` — the recommended method. (2) `event_name` + `fbp` and/or `external_id`, passed consistently from browser and server.

**Method 1: `event_id` + `event_name` (recommended).**

- An event is considered identical when, for corresponding events: the Pixel's `eventID` matches the CAPI `event_id`, **and** the Pixel's `event` matches the CAPI's `event_name`. Both events must carry the same `event_id` and the same `event_name`; this is an explicit documented requirement, not an option (Pixel side: `eventID` is the fourth argument of the `fbq('track', ...)` call, or the `eid` parameter of the image pixel).
- Dedupe window: **48 hours**. "If we find the same server key combination (`event_id` and `event_name`) and browser key combination (`eventID` and `event`) sent to the same Pixel ID within 48 hours, we discard the subsequent events." Events are only deduplicated if received within 48 hours of the first event with a given `event_id`.
- Which event wins: "If server and browser events do not differ meaningfully in their content, we generally prefer the event that is received first." Additionally, per the Server Event Parameters page: if a server and browser/app event arrive at approximately the same time (within **5 minutes** of each other), Meta **favors the browser/app event** ([Server Event Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/server-event)).
- Behavior when payloads differ: the docs say Meta "employ[s] a number of strategies to deduplicate between the events which may help improve optimization and measurement" and dedupes when the events "do not differ meaningfully in their content" — the exact strategies are not documented. Any finer rule for divergent payloads is **unverified**.

**Method 2: `fbp` / `external_id`.**

- Compare `event_name` + `fbp` and/or `external_id` combinations between the browser event and the server event; if they do not differ meaningfully, prefer the first received.
- Documented limitations: it generally only deduplicates browser-then-server ordering (a server event is not discarded when an identical browser event arrives more than 48 hours later / has not been received in the past 48 hours); and it does not deduplicate two consecutive events from a single source (two browser-only or two server-only events with the same info are both kept).

**Server-only duplicate handling.** Sending the same `event_id` + `event_name` more than once to the Conversions API keeps only the first copy — this is what makes batch retries safe ([Using the API](https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api)).

**Sources used (all fetched live, 2026-12-13)**

1. https://developers.facebook.com/docs/marketing-api/conversions-api/parameters
2. https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/main-body
3. https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/server-event
4. https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/custom-data
5. https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters
6. https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/external-id
7. https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api
8. https://developers.facebook.com/docs/marketing-api/conversions-api/deduplicate-pixel-and-server-events
9. https://developers.facebook.com/docs/graph-api/changelog

## 4. Meta Pixel advanced matching

**Manual advanced matching.** Visitor data is passed as a JSON object in the **third parameter of `fbq('init')`** in the pixel base code; parameters must be placed in the base code or the values are not treated as manual advanced matching values ([Advanced Matching](https://developers.facebook.com/docs/facebook-pixel/advanced/advanced-matching)). The call shape is:

```js
fbq("init", "283859598862258", {
  em: "email@email.com", // values are hashed automatically by the pixel using SHA-256
  fn: "first_name",
  ln: "last_name",
});
```

Meta accepts **both lowercase unhashed and normalized SHA-256 hashed email addresses** in these calls ([Advanced Matching](https://developers.facebook.com/docs/facebook-pixel/advanced/advanced-matching)). The same page defines the full parameter set — `em` (email), `fn`/`ln` (names), `ph` (phone, digits only including country code), `external_id`, `ge`, `db`, `ct`, `st`, `zp`, `country` — each with its required normalization. Pre-hashed (SHA-256) values can also be passed through a hidden `<img>` tag as `&ud[em]=<hash>` query parameters on the `facebook.com/tr` pixel request ([Advanced Matching](https://developers.facebook.com/docs/facebook-pixel/advanced/advanced-matching)).

**Automatic advanced matching.** "To automatically implement advanced matching use the Events Manager" ([Advanced Matching](https://developers.facebook.com/docs/facebook-pixel/advanced/advanced-matching), which links to the Help Center article "Set up Automatic Advanced Matching"). The Help Center article itself (`business/help/1993001664341800`) is login-gated in every live and archived capture we checked, so its toggle-level details are **unverified**. The literal init option string `enableAutoAdvancedMatching` is **unverified**: it does not appear in the live advanced-matching page nor in its 2021-12-05 archived version ([Wayback snapshot](https://web.archive.org/web/20211205204315/https://developers.facebook.com/docs/facebook-pixel/advanced/advanced-matching/)).

**What data it sends.** When advanced matching fields are filled, the pixel sends those field values (hashed to SHA-256 by the pixel when unhashed) alongside pixel events, so they can be matched to Meta accounts. Meta's GDPR doc lists what the pixel receives generally (HTTP headers incl. IP, pixel ID + Facebook cookie, button click data, optional conversion values, form field _names_) and states: "We don't capture field values unless you include them as part of Advanced Matching, or conversion tracking" ([GDPR — Meta Pixel](https://developers.facebook.com/documentation/meta-pixel/implementation/gdpr)). The server-side mirror of the same identifiers is the CAPI `user_data` parameters (`em`, `ph`, `fn`, `ln`, …), which **require SHA-256 hashing when sent via the Conversions API** (the Business SDK hashes automatically) ([Customer Information Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters)).

**Consent.** The pixel has a documented consent API: call `fbq('consent', 'revoke')` before `fbq('init')` — "You need to call revoke on every page" — which pauses sending pixel fires to Facebook, then `fbq('consent', 'grant')` once affirmative cookie consent is granted ([GDPR — Meta Pixel](https://developers.facebook.com/documentation/meta-pixel/implementation/gdpr)). On the cookie-disclosure side, Meta's Business Help Center article "About cookie settings for the Meta Pixel" states the business tools terms "require you to clearly disclose to your website visitors how you use cookies and how you share data collected on your websites with third parties," and that the pixel by default uses both first- and third-party cookies (a third-party-cookies-only mode exists) ([About cookie settings for the Meta Pixel](https://www.facebook.com/business/help/471978536642445) — via [Wayback snapshot 2023-02-16](https://web.archive.org/web/20230216150227/https://www.facebook.com/business/help/471978536642445); page now login-gated). How advanced matching specifically interacts with consent platforms (CMPs) is **unverified** from a retrievable primary source.

## 5. The `_fbp` and `_fbc` cookie formats

**`_fbp` (browser ID).** "When the Meta Pixel is installed on a website, and the Pixel uses first-party cookies, the Pixel automatically saves a unique identifier to an `_fbp` cookie **for the website domain** if one does not already exist" ([ClickID and the fbp and fbc Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc)). Its value has the form `version.subdomainIndex.creationTime.randomnumber`, i.e. `fb.<subdomainIndex>.<UNIX-milliseconds>.<random>`:

- `version` — always the prefix `fb`
- `subdomainIndex` — which domain the cookie is defined on (`com` = 0, `example.com` = 1, `www.example.com` = 2)
- `creationTime` — UNIX time since epoch **in milliseconds** when the cookie was saved
- `randomnumber` — generated by the Meta Pixel SDK so every `_fbp` is unique

Documented example: `fb.1.1596403881668.1116446470` ([fbp-and-fbc](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc)). The default expiry of the browser-set `_fbp` cookie is **unverified** — the doc does not state it, and Meta's Cookies Policy page could not be retrieved (redirect to a login/consent page in live and archived captures).

**`_fbc` (Click ID).** `fbclid` is a Meta-generated URL parameter appended to advertiser links from Facebook/Instagram ads; it is **case sensitive** and must not be modified ([fbp-and-fbc](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc)). The `_fbc` cookie only exists once a click carrying `fbclid` has been seen: the pixel automatically stores the ClickID in `_fbc` "once available," or the advertiser stores it server-side ([fbp-and-fbc](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc)). Its value has the form `version.subdomainIndex.creationTime.<fbclid>` — same semantics as `_fbp` except the last part is the `fbclid` value, and `creationTime` is when the `_fbc` was stored (or, if you don't save the cookie, when you first observed the `fbclid`). Documented example: `fb.1.1554763741205.AbCdEfGhIjKlMnOpQrStUvWxYz1234567890` ([fbp-and-fbc](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc)). If you generate `fbc` server-side without saving a cookie, use `subdomainIndex` = 1. Meta recommends setting `_fbc` as an HTTP cookie with a **90-day expiry**, and only when the `_fbc` cookie doesn't exist or the URL's `fbclid` differs from the one already in the cookie; alternatively store the formatted value in backend storage ([fbp-and-fbc](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc)).

**Sending `fbp`/`fbc` via CAPI.** `user_data` includes `fbp` (Browser ID, string) and `fbc` (Click ID, string), both **"Do not hash"**, with exactly the formats above (`fb.${subdomain_index}.${creation_time}.${random_number}` / `fb.${subdomain_index}.${creation_time}.${fbclid}`) ([Customer Information Parameters](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters)). Meta recommends always sending both values when available — read the `_fbp`/`_fbc` cookies from the request's `Cookie` headers and pass them through to every server event, refreshing profiles with the latest values since they change across browser sessions ([fbp-and-fbc](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc)).

## 6. Test and verification tooling

**Test Events tool and `test_event_code`.** The Test Events tool lives at `Events Manager > Data Sources > Your Pixel > Test Events`. It generates a test ID; send that ID as the **`test_event_code`** parameter on the `/events` POST (top-level, alongside `data`), and event activity appears in the Test Events window. It is for testing only — "You need to remove it when sending your production payload." Events sent with `test_event_code` are **not dropped**: they flow into Events Manager and are used for targeting and ads measurement ([Using the API](https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api)). Sent events should be verifiable in Events Manager within ~20 minutes ([Verifying Your Setup](https://developers.facebook.com/documentation/ads-commerce/conversions-api/verifying-setup)).

**EMQ (Event Match Quality).** "A measure of how effective your server event's customer information parameters may be at matching events to a Facebook account." Scored **1 to 10**; Meta recommends aiming for **6.0 or higher**. Shown on the **Overview page** for the pixel in Events Manager (click the score for details and improvement recommendations), and queryable programmatically via the **Setup Quality API** ([Verifying Your Setup](https://developers.facebook.com/documentation/ads-commerce/conversions-api/verifying-setup)).

**Deduplication and coverage diagnostics.** In Events Manager, under the pixel's **Event Details** for an event type:

- **Event Deduplication tab** — shows "Rate of Events Deduplicated" (percentage of events deduplicated from each event source; a warning appears when too low) and "Rate of Deduplication Key Usage" (percentage of events from each source containing each dedupe key, with an "Overlap" figure; low overlap means non-unique keys or events sent from only one source) ([Verifying Your Setup](https://developers.facebook.com/documentation/ads-commerce/conversions-api/verifying-setup)). The dedup rule itself: same `event_id` + `event_name` → only the first copy is kept ([Using the API](https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api)).
- **Event Freshness tab** — average event delay from `event_time` to receipt, on a scale from Real Time to Weekly ([Verifying Your Setup](https://developers.facebook.com/documentation/ads-commerce/conversions-api/verifying-setup)).

**Conversions API Gateway.** The Gateway is a self-serve configuration option in Events Manager that lets a business run a Conversions API integration "without dedicated developer resources, so no coding is necessary": you self-provision a Meta-provided server instance (runnable on AWS EKS, AWS ECS Express, or GCP) inside your own cloud account, and a middleware module receives browser events from a Meta Pixel pointed at the Gateway endpoint, transforms them into Conversions API events, and forwards them to Meta — with `event_id` deduplication keys auto-generated and propagated between channels, plus an admin UI for monitoring ([Conversions API Gateway overview](https://developers.facebook.com/documentation/ads-commerce/gateway-products/conversions-api-gateway)). A direct integration is the documented alternative: the CAPI docs specify sending events as a hand-rolled `POST` to `https://graph.facebook.com/{API_VERSION}/{PIXEL_ID}/events?access_token={TOKEN}` ([Using the API](https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api)), and the Gateway overview explicitly contrasts Gateway auto-updates with "manual direct integrations" — i.e. both are supported paths ([Conversions API Gateway overview](https://developers.facebook.com/documentation/ads-commerce/gateway-products/conversions-api-gateway)). (Separately, Meta also offers a fully managed "Conversions API with Meta" option for pixel-only setups, enabled in Events Manager with nothing to host — same overview page.)

## 7. Authentication and setup

**Token types.** Meta distinguishes five access-token types: app, client, page, system user, and user tokens ([Access Tokens](https://developers.facebook.com/docs/facebook-login/access-tokens)). For server-to-server Conversions API sending, the relevant type is the **system user access token**: "System User access tokens let your app perform programmatic, automated actions on Ad objects or Pages without requiring input from an app user or re-authentication" ([Access Tokens](https://developers.facebook.com/docs/facebook-login/access-tokens)). The endpoints called with a system token check that the identified system user has access to the requested resource and reject the request otherwise.

**Creating a long-lived token in Business Manager.** System users are created in Business Settings → **Users → System Users** ("+Add", with an **Admin** or **Employee** role), then assets are assigned and a token is generated via the **Generate token** button, where you select the app, "choose a token expiration preference, and assign the required permissions for your use case" ([Access Tokens — Generate a system user access token](https://developers.facebook.com/docs/facebook-login/access-tokens)). Admin system users have full access to all assets owned by or shared with the business portfolio by default; employee system users must be granted access to individual assets. User tokens come in short-lived (~1–2 hours) and long-lived (~60 days) forms, and "Apps with Standard access to the Marketing API receive long-lived tokens that do not expire based on time, though they are still subject to invalidation for other reasons. This also applies to access tokens for System Users in Business Manager" ([Access Tokens — Short-lived and long-lived tokens](https://developers.facebook.com/docs/facebook-login/access-tokens)) — i.e. system-user tokens are the long-lived kind. Meta warns not to depend on these lifetimes remaining the same.

**CAPI-specific token flows (both documented as permission-free).** The [Conversions API get-started page](https://developers.facebook.com/docs/marketing-api/conversions-api/get-started) documents two ways to get a token:

- _Events Manager (recommended):_ choose the pixel → Settings tab → Conversions API section → **Generate access token** (visible only to users with developer privileges). Clicking **Manage** next to Conversions API under Manage Integrations "automatically creates a Conversions API app and Conversions API system user for you. There is no need to go through App Review or request any permissions."
- _Your own app + system user:_ in Business **Settings**, assign a Pixel to your system user (or create one there), select it, and click **Generate Token**. "Your app does not need to go through App Review. You do not need to request any permissions."

**Assets the token needs.** The documented asset requirement is **pixel/dataset access**: the pixel must be assigned to the system user ([get-started](https://developers.facebook.com/docs/marketing-api/conversions-api/get-started)), and the Dataset Quality API's setup guide describes the same flow as assigning the **Pixels** asset with the **Manage Pixel** permission to the CAPI system user ([Dataset Quality API — Ownership and access](https://developers.facebook.com/documentation/ads-commerce/conversions-api/dataset-quality-api)). None of the fetched CAPI setup pages list ad-account access as a requirement for sending events — whether an ad-account assignment is ever needed is **unverified** (not documented for this flow in the sources fetched).

**Dataset id vs pixel id.** Meta uses "dataset" as its umbrella term for the Events Manager data source behind the CAPI, and the two terms are used interchangeably in the docs: "Server events are linked to a dataset ID and are processed like events sent using the Meta Pixel" ([Conversions API overview](https://developers.facebook.com/documentation/ads-commerce/conversions-api)); events are posted to `https://graph.facebook.com/{API_VERSION}/{PIXEL_ID}/events` ([Using the API](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api)), and the Dataset Quality API's `dataset_id` parameter is documented as "The ID of dataset (Pixel) to retrieve quality data" ([Dataset Quality API](https://developers.facebook.com/documentation/ads-commerce/conversions-api/dataset-quality-api)). In Events Manager, the data source is found under **Data Sources** → the pixel corresponding to your `PIXEL_ID` (Overview tab shows received raw/matched/attributed events and the connection method; Test Events tab is the test tool) ([Using the API — Verify Events](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api)). There is no evidence of a separate second numeric id to track: treat the pixel id as the dataset id. (Whether Events Manager displays the label "dataset ID" verbatim next to the id is **unverified** from the fetched pages.)

**Expiry, invalidation, and `debug_token`.** "Facebook will not notify you that an access token has become invalid" — unless the app tracks expiry itself, it learns of invalidation only when a call fails, and tokens "may be invalidated before the expected expiration time" due to security-related events ([Debugging and Error Handling](https://developers.facebook.com/docs/facebook-login/access-tokens/debugging-and-error-handling)). Invalid tokens surface as `OAuthException` code **190**, with subcodes 463 (expired), 460 (logged out), 458 (de-authorized), 467 (invalid) ([Debugging and Error Handling](https://developers.facebook.com/docs/facebook-login/access-tokens/debugging-and-error-handling), [Handle Errors](https://developers.facebook.com/docs/graph-api/guides/error-handling)). To inspect a token, call `GET https://graph.facebook.com/debug_token?input_token={token-to-inspect}&access_token={valid-token}` (both tokens must be from the same app); the response includes `is_valid`, `type`, `scopes`/`granular_scopes`, `expires_at`, `data_access_expires_at`, and (for long-lived tokens) `issued_at`. There is also a [debug tool UI](https://developers.facebook.com/tools/debug) ([Debugging and Error Handling](https://developers.facebook.com/docs/facebook-login/access-tokens/debugging-and-error-handling)).

**Minimum permissions/scopes.** The documented requirement for sending CAPI events is effectively **none**: both documented token flows explicitly require no App Review and no requested permissions ([get-started](https://developers.facebook.com/docs/marketing-api/conversions-api/get-started)); what matters is the asset assignment (pixel, with **Manage Pixel**) on the system user ([Dataset Quality API — setup](https://developers.facebook.com/documentation/ads-commerce/conversions-api/dataset-quality-api)). No CAPI-specific scope (e.g. an `ads_management` requirement for `/events`) is stated anywhere in the fetched CAPI docs. The `ads_management` association exists only for adjacent surfaces: the Marketing API generally requires the `ads_management` permission on _user_ tokens ([SDK readme on npm](https://www.npmjs.com/package/facebook-nodejs-business-sdk)), and the **Dataset Quality API** requires `ads_read` plus (`ads_management` **or** `business_management`) app permissions at basic level (advanced-level `ads_management` + the Marketing API Access Tier feature for high-volume partners), with the user permission "Partial access → Use events dataset" ([Dataset Quality API](https://developers.facebook.com/documentation/ads-commerce/conversions-api/dataset-quality-api)). We are not adopting the Dataset Quality API, so no Marketing API scope is needed for the planned integration.

## 8. Rate limits and error handling

**Documented rate limits for `/events`.** Meta's own statement: "There is no specific rate limit for the Conversions API. Conversions API calls are counted as Marketing API calls. The only limitation is that you can send us up to 1,000 events at a time" ([Using the API — API Limits](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api)). The batch limit is 1,000 events in the `data` array, with a recommendation to send events as they occur, ideally within an hour ([Using the API — Batch Requests](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api)). Marketing API calls are excluded from the Graph API Platform rate limits and instead fall under **Business Use Case (BUC) rate limits** ([Graph API Rate Limits](https://developers.facebook.com/docs/graph-api/overview/rate-limiting), [Using the API — API Limits](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api)).

**BUC mechanics.** BUC limits are applied per ad account across the same business use case (all Ads Management endpoints share one quota per ad account), with quota depending on the app's Marketing API access tier — development tier by default, more quota at Full access (the tier formerly called "Advanced Access"; the pages' warning banners note Standard Access is now "Limited Access" and Advanced Access is "Full Access") ([Rate Limits — Business Use Case](https://developers.facebook.com/docs/graph-api/overview/rate-limiting)). The documented Ads Management quota formula (rolling one-hour window): `300 + 40 × Number of Active ads` calls/hour at Standard/Limited access, `100000 + 40 × Number of Active ads` at Advanced/Full access ([Rate Limits — Ads Management](https://developers.facebook.com/docs/graph-api/overview/rate-limiting)). Usage is reported in the `X-Business-Use-Case-Usage` response header (`call_count` percentage, `estimated_time_to_regain_access` in minutes, `type` such as `ads_management`, `ads_api_access_tier`) ([Rate Limits — Headers](https://developers.facebook.com/docs/graph-api/overview/rate-limiting)). Note the formulas are stated against an ad-account and active-ads basis; no per-dataset/per-pixel requests-per-second figure is published for CAPI — the only hard per-pixel number is the 1,000-events-per-request batch cap.

**Throttling behavior.** "Once a rate limit is reached, any subsequent requests made by your app will fail and the API will return an error code until enough time has passed for the call count to drop below the limit." Documented best practices: when the limit is reached, stop making API calls (continuing increases the call count and the recovery time), check the usage header, and spread queries evenly to avoid spikes ([Rate Limits](https://developers.facebook.com/docs/graph-api/overview/rate-limiting)). Throttling is documented to surface as **Graph error codes**, not as an HTTP status: code 4 (app throttled), 17 (user throttled), 341 (application limit reached), and BUC code **80004** with subcode 2446079 for Ads Management ([Rate Limits — Error Codes](https://developers.facebook.com/docs/graph-api/overview/rate-limiting), [Handle Errors](https://developers.facebook.com/docs/graph-api/guides/error-handling)). No HTTP-429 semantics are documented on the fetched pages — whether `/events` can return HTTP 429 is **unverified**.

**Error response shape.** Errors return `{ error: { message, type, code, error_subcode, error_user_title, error_user_msg, fbtrace_id } }`; `fbtrace_id` is the support identifier to attach when reporting a problem ([Handle Errors](https://developers.facebook.com/docs/graph-api/guides/error-handling)).

**Common error codes relevant to CAPI sends** ([Handle Errors](https://developers.facebook.com/docs/graph-api/guides/error-handling), [Rate Limits — Error Codes](https://developers.facebook.com/docs/graph-api/overview/rate-limiting), [Debugging and Error Handling](https://developers.facebook.com/docs/facebook-login/access-tokens/debugging-and-error-handling)):

| Code                             | Meaning                                            | Recovery                                        |
| -------------------------------- | -------------------------------------------------- | ----------------------------------------------- |
| 190 (+ subcodes 458/460/463/467) | Access token expired, revoked, or invalid          | Get a new token (regenerate in Events Manager)  |
| 102                              | Session/token invalid                              | Get a new token                                 |
| 10, 200–299                      | Permission denied or removed                       | Handle missing permissions                      |
| 1, 2                             | Unknown / service — temporary issue, downtime      | Wait and retry                                  |
| 4, 17                            | App/user throttle                                  | Wait and retry; examine request volume          |
| 341                              | Application limit reached (downtime or throttling) | Wait and retry                                  |
| 368                              | Temporarily blocked for policy violations          | Wait and retry                                  |
| 80004 (+subcode 2446079)         | BUC rate limit — Ads Management                    | Back off; see `estimated_time_to_regain_access` |

**Documented retry guidance.** Batch retries are explicitly safe when `event_id` is set: "If any event in a batch is invalid, the request returns an error — but valid events with an `event_id` are still accepted. Fix the invalid events and resend the whole batch; the events we already stored are dropped as duplicates, with no double-counting" ([Using the API — Batch Requests](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api)). Deduplication keys on `event_id` + `event_name`, keeping the first copy ([Using the API](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api)). Two hard failure modes to respect: an `event_time` older than 7 days errors the **entire** request and no events in it are processed, and offline/physical-store events should be uploaded within 62 days ([Using the API — Upload Time versus Event Transaction Time](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api)). Temporary errors (1/2) and throttle errors (4/17/341) should be retried after waiting ([Handle Errors](https://developers.facebook.com/docs/graph-api/guides/error-handling)); permission and token errors are not retryable and need new tokens/permissions. Beyond these, no endpoint-specific retry/backoff algorithm is published for CAPI — anything more prescriptive is **unverified**.

## 9. Official SDK landscape (Node.js)

**The package.** Meta's official Node SDK is [`facebook-nodejs-business-sdk`](https://www.npmjs.com/package/facebook-nodejs-business-sdk) (repo `github.com/facebook/facebook-nodejs-business-sdk` per the npm repository field; Meta's docs also link a `github.com/meta/...` mirror of the same SDKs). At verification time: **version 27.0.0, last publish 2026-11-19** (npm "last publish 24 days ago"; registry timestamp 2026-11-19 07:06 UTC), 102 published versions, ~633,515 weekly downloads, license "Facebook Platform License" ([npm](https://www.npmjs.com/package/facebook-nodejs-business-sdk), [registry metadata](https://registry.npmjs.org/facebook-nodejs-business-sdk/latest)). It is actively maintained: Meta publishes it (maintainers include `adsapi@meta.com`), and the readme states the SDK is autogenerated from Meta's [SDK Codegen](https://github.com/facebook/facebook-business-sdk-codegen) — the 27.0.0 release lines up with the current Graph API v27.0 (see part 1).

**Conversions API support.** Yes — first-class. The readme's Conversions API section documents the `ServerEvent` / `UserData` / `CustomData` / `EventRequest(...).setEvents([...]).execute()` flow against a pixel id, and the SDK bundles the Conversions API Parameter Builder (`capi-param-builder-nodejs`) so customer-information parameters (email, phone, …) are "normalized and SHA-256 hashed automatically" and `fbc`/`fbp`/`client_ip_address`/`event_source_url`/`referrer_url` can be auto-filled from an incoming HTTP request via `setRequestContext()` ([npm readme](https://www.npmjs.com/package/facebook-nodejs-business-sdk)). The docs also document advanced Business SDK CAPI features (asynchronous requests, concurrent batching, custom HTTP service interface; Node.js ≥ 7.6.0) ([Using the API — Business SDK Features](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api)).

**What it costs to adopt** (from the registry manifest for 27.0.0, [registry metadata](https://registry.npmjs.org/facebook-nodejs-business-sdk/latest), and the [npm page](https://www.npmjs.com/package/facebook-nodejs-business-sdk)):

- **7 runtime dependencies:** `axios` ^1.4.0 (its own HTTP client — redundant next to native `fetch`), `mixwith` ~0.1.1, `js-sha256` ^0.9.0, `iso-3166-1` ^2.1.1, `currency-codes` ^1.5.1, `email-validator` ^2.0.4, `capi-param-builder-nodejs` ^1.3.1.
- **Size:** 1,408 files, ~37.8 MB unpacked — the codegen covers the entire Marketing API object surface (AdAccount, Campaign, …), of which a CAPI sender uses a handful of classes; main entry is a bundled `dist/cjs.js` (CommonJS).
- **TypeScript:** types are **not bundled** — npm flags the package as typed via the separate `@types/facebook-nodejs-business-sdk` DefinitelyTyped package, i.e. generated-declaration fidelity we don't control. The source is Flow-typed JS.

**Assessment for this repo.** The integration surface we need is small and fully documented: one endpoint (`POST /v27.0/{pixel_id}/events`), SHA-256 hashing of customer-information parameters (native `node:crypto`), an `event_id` for dedup, and the error/backoff rules in section 8 — a ~100-line typed client on native `fetch` with zod-validated payloads matches the repo's existing hand-rolled Barion/Számlázz.hu pattern and its values (no-JS-first, minimal deps, strict typing without casts). Adopting the SDK instead would add `axios` plus six more runtime packages, ~37.8 MB of unpacked generated code we would barely touch, and a third-party `@types` package of unknown fidelity — while the features that genuinely add value (auto-hashing/normalization, request-context autofill, concurrent batching helpers) duplicate logic we would rather own and type ourselves. It is not unmaintained — if we ever want Meta's exact normalization behavior (e.g. the Parameter Builder's email/phone canonicalization) without maintaining it ourselves, the SDK is the documented way to get it — but for a purchase-event sender the hand-rolled client is the better fit.

_Not independently verified:_ GitHub issue-response health, dependents' usage patterns, or bundle-size impact on install time (npm page counts and manifest data are the evidence used here).

## 10. Implications for issue #135

**Client choice.** The integration surface is one endpoint (`POST
https://graph.facebook.com/v27.0/{PIXEL_ID}/events`), SHA-256 hashing via native
`node:crypto`, an `event_id`, and the §8 retry rules — the hand-rolled typed client on native
`fetch` with zod-validated payloads (the Barion plugin's `api-client.ts` pattern) is the right
fit; the official SDK is rejected per §9 (axios + ~37.8 MB of generated code, no bundled
types). Pin the Graph version (v27.0) deliberately — every version is supported ≥2 years (§1).
Error responses are `{ error: { message, type, code, error_subcode, fbtrace_id } }` (§8).

**Purchase payload corrections.** `currency` + `value` are required for Purchase (§1), and
`num_items` is documented for `InitiateCheckout` **only** — the current client Purchase payload's
`num_items` must be dropped in favor of `contents[]` (`id`, `quantity`, `item_price`).
`content_type: product` (or `product_group` if the ids are variant-level) and the `content_ids`
vocabulary must be fixed once (native variant ids vs `ProductDefinition.productId`) and kept
consistent between client and server events (§1).

**Website-event requirements.** `action_source: "website"` additionally requires
`event_source_url` and `client_user_agent` (§1). The order captures nothing of the browser
today: the checkout submission would need to record the buyer's user agent (a data-minimisation
line for the privacy notice) and the server derives `event_source_url` from the order's
`originDomain`. Whether to send without them (degraded matching) or store them is an
implementation decision the API does not settle.

**event_time.** Unix seconds, GMT, up to **7 days in the past**; one older event errors the
whole request (§1, §8). The reconciliation-sweep path must decide what happens when a payment
confirmation is processed more than 7 days after the fact (skip vs. send with current time) —
the API gives no third option.

**Dedupe mechanics.** Client and server events must carry the same `event_id` **and** the same
`event_name`; the 48-hour window keeps the first copy, with the browser event favored within 5
minutes (§3). The order code is Meta's own suggested `event_id` value (§1). Firing order is
safe either way: the Barion callback typically records the payment before the confirmation
page's poll sees `Succeeded`, and bank-transfer orders send only the server event. Retrying a
failed send is explicitly safe — valid events with an `event_id` survive a batch resend as
dropped duplicates (§8).

**Handle storage.** The zod validation of the stored handle follows §5 exactly: `_fbp` =
`fb.<subdomainIndex>.<UNIX-ms>.<random>`, `_fbc` = `fb.<subdomainIndex>.<UNIX-ms>.<fbclid>`
(fbclid is case-sensitive and unmodified; server-derived `_fbc` without a cookie uses
subdomainIndex 1). `fbp`/`fbc` ride `user_data` **unhashed** ("Do not hash"), and Meta
recommends always sending both when available and refreshing with the latest values (§5) —
which is the data-minimisation tension the issue already resolves by storing them only under
`marketing` consent. Hashed email follows the §2 normalization table (trim + lowercase before
SHA-256).

**Consent mechanism.** Meta documents a pixel consent API (`fbq('consent', 'revoke'/'grant')`,
§4) — the site's stricter invariant (never load the pixel without `marketing` consent,
`src/lib/tracking.ts`) stays; the documented API is only a fallback if the invariant ever
changes. Advanced matching can pass the buyer's email as the third `fbq('init')` argument
(pixel hashes it itself, §4) — the client Purchase enrichment hook, gated by the same consent.

**Verification workflow.** `test_event_code` events are **not dropped** — they flow into
Events Manager and are used for targeting/measurement (§6), so sandbox verification runs
against the real pixels deliberately and only via the Test Events tab. Events appear within
~20 minutes; EMQ target ≥ 6.0; the Deduplication tab's "key usage overlap" is the concrete
check that client and server dedupe actually works (§6).

**Owner setup runbook (slice 0).** Two pixels (babasarok.net, bellacot.eu — the ADR 0021
§5 "babacot.eu" text was stale and has been corrected to bellacot.eu, the live domain per
code, tests and git history). Per pixel: Events Manager → Settings → Conversions API → **Generate
access token** — no App Review, no permissions (§7); what matters is the pixel asset with
Manage Pixel on the system user. Tokens are long-lived and invalidation is silent (code 190,
§7/§8) — the client must treat 190 as non-retryable and surface it. Per-domain pixel + token
config in `backend/src/env.ts` follows the `barionConfigFromEnv` factory pattern, selected by
the already-captured `order.customFields.originDomain`.

**Volume.** A handful of purchases per day: the 1,000-events batch cap is irrelevant, and
there is no CAPI-specific rate limit — sends fall under Marketing-API BUC quotas tied to ad
accounts (§8). A non-issue at this scale, but the client should honor the documented
"stop on throttle codes 4/17/341/80004" rule.

**Fire-or-skip unattributable events.** The API accepts events with no `fbp`/`fbc` — matching
just degrades (§5). Whether to send a server event for an order that carries no handle
(consent declined) is the issue's open call, not something the API forces: sending buys no
attribution while still sending the hashed email.

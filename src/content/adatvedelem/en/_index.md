---
title: Privacy notice
cookieBannerHeading: "Data protection matters to us"
cookieBannerText: "This site uses cookies to measure visits and order conversions: Google Analytics / Google Ads (Google) and Facebook Pixel (Meta). The measurements only start after you consent, and you can change your choice at any time in the Privacy notice."
cookieCategories:
  - key: necessary
    label: "Strictly necessary cookies"
    description: "These cookies and storage entries are essential for the basic functions of the website (storing your consent choice, storefront/currency preference, active checkout session) and for payment fraud prevention (Base Barion Pixel)."
    locked: true
    cookies:
      - name: "dataProtectionConsent"
        domain: "babasarok.net"
        lifetime: "Until you change your choice"
      - name: "babasarok-storefront"
        domain: "babasarok.net"
        lifetime: "1 year"
      - name: "session"
        domain: "api.babasarok.net"
        lifetime: "Session"
      - name: "ba_vid, ba_vid.*"
        domain: "barion.com"
        lifetime: "1.5 years from last update"
      - name: "ba_sid, ba_sid.*"
        domain: "barion.com"
        lifetime: "30 minutes"
  - key: analytics
    label: "Analytics cookies"
    description: "They help us understand how the website is used so that we can improve the user experience. (Google Analytics)"
    locked: false
    cookies:
      - name: "_ga, _ga_*"
        domain: "babasarok.net"
        lifetime: "2 years"
  - key: marketing
    label: "Marketing cookies"
    description: "Used to display personalised advertisements and content, and to measure the effectiveness of campaigns. (Google Ads, Meta)"
    locked: false
    cookies:
      - name: "_gcl_*"
        domain: "babasarok.net"
        lifetime: "2 years"
      - name: "_fbp"
        domain: "babasarok.net"
        lifetime: "30 days"
      - name: "_fbc, _fr"
        domain: "babasarok.net"
        lifetime: "365 days"
---

This privacy notice (hereinafter: the notice) explains what personal data we process while using babasarok.net, on what legal basis, for how long, and what your rights are under Regulation (EU) 2016/679 (GDPR).

## 2. What data we process and why

### Orders, invoicing and quote requests

When you place an order or request a quote on the "Checkout" page, you send us the following data: name, e-mail address, phone number, delivery address (if the chosen delivery method requires it), billing name and address, optionally company name and tax number, any message, and the contents of the basket (the selected products and their settings, together with the price calculation).

The legal basis of the processing is entering into and performing the contract (Article 6(1)(b) GDPR), and for issuing and retaining invoices, compliance with a legal obligation (Article 6(1)(c) GDPR under applicable accounting and tax laws).

### Online payment (Barion)

If you choose online bank card or Barion balance payment, the payment is processed through **Barion Payment Inc. (Barion Payment Zrt.)**, which acts as an independent data controller. We pass the data required to execute the transaction and 3D Secure authentication (name, e-mail address, phone number, billing and shipping address, order items and total) to Barion (legal basis: performance of a contract, Article 6(1)(b) GDPR). Bank card and other payment details never reach us and are processed solely by Barion under its own [Privacy Notice](https://www.barion.com/en/privacy-notice/).

### Fraud prevention (Base Barion Pixel)

The site runs the **Base Barion Pixel** to detect and prevent bank card payment fraud. **Barion Payment Inc.** acts as an independent data controller on the basis of its legitimate interest in fraud prevention (Article 6(1)(f) GDPR); therefore it does not require marketing consent, and data collected by the Base Pixel is not used for marketing purposes. Barion uses your browser's digital fingerprint and session data to filter fraudulent sessions on this site and across other merchants using Barion Smart Gateway. Full details are in chapter 5.4 of [Barion's Privacy Notice](https://www.barion.com/en/privacy-notice/).

### Visiting the site and contact

The contact page only shows our contact details; visiting the page in itself does not collect contact personal data. The content of your order in progress and your language preference stay in your browser's local/session storage, and order data only reaches our server when you use checkout.

### Measurement tools (only with your consent)

The site measures visits and order conversions. If you expressly consent, the following tools are loaded:

- **Google Analytics / Google Ads** (Google LLC) — measures visits and order conversions via Google Tag Manager.
- **Meta Pixel and Meta Conversions API** (Meta Platforms Inc.) — measures visits to the site and order conversions. When marketing consent is given, placing an order also records the Meta browser/click identifiers (`_fbp`, and `_fbc` if present) and your browser `User-Agent` on the order, and sends them together with a one-way SHA-256 hash of your e-mail address to Meta from our server for accurate purchase attribution.

The legal basis for the measurement is your consent. These tools store cookies on your device and forward the visitor's IP address and device data to the providers. Both providers are US companies, therefore the international transfer of the data is carried out on the basis of the European Commission's standard contractual clauses (SCC) and a data protection addendum (DPA) concluded with the providers. If you do not give your consent, the measurement tools are not loaded.

You can modify or withdraw your consent at any time with the "Change consent" button below; the withdrawal takes effect immediately (the measurements no longer start), and it does not affect the validity of the consent-based processing that took place before the withdrawal.

## 3. Cookies and browser storage

### Strictly necessary cookies and storage

These are required for site operation and payment fraud prevention, so they are active without marketing consent:

- **`babasarok-storefront`** (`babasarok.net`, 1 year): remembers a manually chosen storefront/currency (HU/EUR).
- **`session`** (`api.babasarok.net`, session): identifies your active checkout/order session with our shop server.
- **`dataProtectionConsent`** (local storage, until you change your choice): stores your cookie consent decision.
- **`ba_vid` and `ba_vid.*`** (Barion Payment Inc., 1.5 years from last update): detects fraud during online payments through Barion Smart Gateway based on your browser's digital fingerprint and browsing habits across sessions. Each visit extends the expiry by 1.5 years; processing is based on Barion's legitimate interest in fraud prevention.
- **`ba_sid` and `ba_sid.*`** (Barion Payment Inc., 30 minutes): identifies your browser session on this site and across websites for Barion Smart Gateway fraud prevention.

### Measurement cookies (only with your consent)

If you consent to the measurement tools, the following cookies may end up on your device:

- **Google cookies** (`_ga`, `_ga_*`, `_gcl_*`): set by Google, for at most 2 years; for analytics and ad-measurement purposes.
- **Meta cookies** (`_fbp`: 30 days; `_fbc`, `_fr`: at most 365 days): set by Meta, for ad-measurement purposes.

## 4. Where your data goes (processors and independent controllers)

- **Our own webshop system (Vendure) — Hetzner Online GmbH** (Germany, data processor) — we store orders and quote requests on our own self-hosted server.
- **Cloudflare, Inc.** (data processor) — hosting and delivery of the site (CDN), short-lived client error logs, sending order confirmation e-mails (Cloudflare Email Sending), and Email Routing (forwarding customer replies to the operator's Gmail mailbox — **Google LLC**).
- **Barion Payment Inc. (Barion Payment Zrt.)** (H-1117 Budapest, Irinyi József utca 4–20., reg. no. 01-10-048552, Central Bank of Hungary license no. H-EN-I-1064/2013, [Privacy Notice](https://www.barion.com/en/privacy-notice/)) — **independent data controller** for online payment processing and Base Barion Pixel fraud prevention.
- **KBOSS.hu Kft. (Számlázz.hu)** (H-1031 Budapest, Záhony utca 7., reg. no. 01-09-303201, tax no. 13421739-2-41) — **data processor** for issuing e-invoices and proformas, including statutory reporting to the Hungarian Tax Authority (**NAV Online Számla**).
- **GLS General Logistics Systems Hungary Kft.** (H-2351 Alsónémedi, GLS Európa utca 2., privacy contact: `adatvedelem@gls-hungary.com`) — **independent data controller** (postal service provider) for parcel delivery (name, delivery address, e-mail, phone number, and COD amount where applicable).
- **Google LLC** and **Meta Platforms Inc.** — consent-gated measurement tools, details in section 2.

## 5. How long we store the data

- **Orders and invoicing data:** if the order is fulfilled, we keep it for 8 years (the mandatory accounting and tax record retention period) and delete it afterwards; if a quote does not lead to an order, we delete it after 12 months. Any Meta identifiers (`_fbp`, `_fbc`) and browser `User-Agent` recorded on the order under marketing consent are retained for the lifetime of the order.
- **Consent:** stored in your browser and updated/deleted immediately when you change your choice.
- **Necessary and measurement cookies:** for the periods listed in section 3, and under Barion's Privacy Notice.
- **Cloudflare request and error-log data:** for a short period, according to Cloudflare's publicly available retention policy.

## 6. Your rights

You may request information about, the rectification, erasure or restriction of processing of your personal data; you may object to the processing, and you may also request data portability. We reply to requests by e-mail within 1 month. If you believe that the processing of your personal data violates applicable law, you may lodge a complaint with the National Authority for Data Protection and Freedom of Information ([https://www.naih.hu/](https://www.naih.hu/)).

## 7. Modification of this notice

The data controller may modify this notice at any time in line with changes in the processing or the legal environment. The version in force is the notice published on this page.

_Last modified: 9 December 2026._

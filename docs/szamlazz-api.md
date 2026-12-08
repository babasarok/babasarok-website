# Számlázz.hu and AutoKassza — API grounding for ADR 0021

Last verified: 2026-11-15.

This document grounds the Számlázz.hu and AutoKassza claims in
[ADR 0021](adr/0021-barion-payment-integration.md) against primary sources.
Every claim below was read on an official page the day it was verified; the
URL follows each claim. Hungarian terms are quoted and translated inline.

Primary sources used:

- The official API documentation site: <https://docs.szamlazz.hu> (Hungarian
  and English editions; the Hungarian pages were read).
- The authoritative XML schemas served by Számlázz.hu itself, notably
  <https://www.szamlazz.hu/szamla/docs/xsds/agent/xmlszamla.xsd> (the invoice
  request XSD).
- The official knowledge base: <https://tudastar.szamlazz.hu/gyik>.
- The official product pages: <https://szamlazz.hu/szamla-agent-api>,
  <https://szamlazz.hu/autokassza>.

## 1. The API landscape

**What the ADR assumes:** a Számlázz.hu API exists; its version and canonical
docs are unconfirmed.

**What the official docs say:**

- The API is the **Számla Agent** — "a Számlázz.hu API interfésze, amely 2010
  óta folyamatosan működik" (the Számlázz.hu API interface, running
  continuously since 2010). It exchanges simple XML messages over HTTP.
  There is **no "Számlázz.hu API v3"** — the 3.0/4.0/5.0 versioning found in
  the docs belongs to a different product, the _Pénzügyi adatkapcsolat_
  (financial data connection, see §6), not to the Agent.
  <https://docs.szamlazz.hu/hu/agent/basics/what-is>
- **Canonical doc site:** <https://docs.szamlazz.hu> (Docusaurus-based,
  hu/en). Sections: Számla Agent, PHP API, Pénzügyi adatkapcsolat, Megbízott
  számlakibocsátás. The official PHP wrapper module has its own docs at
  <https://docs.szamlazz.hu/hu/php/>. Site footer showed build `v202611101359`
  (2026-11-10), i.e. actively maintained as of the verification date.
- **Transport:** every operation is an HTTPS `POST` to the single URL
  `https://www.szamlazz.hu/szamla/` with `multipart/form-data`; the **name of
  the form field carrying the XML selects the operation**:
  `action-xmlagentxmlfile` (invoice), `action-szamla_agent_st` (storno),
  `action-szamla_agent_kifiz` (credit entry), `action-szamla_agent_pdf` /
  `action-szamla_agent_xml` (document queries),
  `action-szamla_agent_dijbekero_torlese` (díjbekérő deletion), nyugta
  (receipt) operations, `action-szamla_agent_taxpayer`. One XML = one
  document. <https://docs.szamlazz.hu/hu/agent/basics/sending-requests>
- **Auth:** an **Agent key** (`<szamlaagentkulcs>` in the XML) is the
  recommended credential; username + password (`<felhasznalo>`/`<jelszo>`) is
  the alternative. Agent keys never expire, are case-sensitive and must be
  lowercase, a account may hold at most 17 keys, and all keys of an account
  have identical full rights — no per-key scoping. A username usable with the
  Agent must have access to exactly one invoicing account (error 164
  otherwise).
  <https://docs.szamlazz.hu/hu/agent/basics/authentication>
- **Rate limiting:** the docs document a limit only for the **test
  environment: max 500 invoices per 10 minutes**. For production the docs
  prescribe behavior, not a number: never loop failed requests, at most **5
  attempts for the same request**, repeated violation ("túlzott
  újrapróbálkozás vagy indokolatlan szerverterhelés") can lead to a ban.
  **UNVERIFIED:** a hard production throughput limit is not published.
  <https://docs.szamlazz.hu/hu/agent/basics/error-handling>
- **Pricing:** the Számla Agent is a paid add-on **independent of the account
  package** (usable even with #free), tiered by documents issued per month:
  1–50 docs 2 690 Ft + áfa/hó; 51–3 000 → 9 990 Ft + áfa/hó; 3 001–10 000 →
  14 990 Ft + áfa/hó; above 10 000, +14 990 Ft + áfa per started 10 000.
  Billing is post-paid on the previous month's document count.
  <https://szamlazz.hu/szamla-agent-api>
- **Testing:** "Az automatikus számlázás tesztelése **kizárólag teszt
  fiókban** történhet" — testing must happen in a dedicated test account
  (self-created per <https://tudastar.szamlazz.hu/gyik/teszt-api-hozzaferes>);
  testing in the live account can halt the account's auto-invoicing and the
  Agent fee still applies. Same product page.

## 2. Invoice types the API can create

**What the ADR assumes:** díjbekérő, előlegszámla, végszámla with előleg
beszámítása, and stornó are API capabilities.

**What the official docs say:** all confirmed — one endpoint, type flags in
the `<fejlec>` (header) block:

- **Díjbekérő** (payment request; "előzetes fizetési felszólítás, jogilag nem
  számlának minősül" — an advance payment demand, legally not an invoice):
  `<dijbekero>true</dijbekero>`.
  <https://docs.szamlazz.hu/hu/agent/generating_invoice/settings_and_rules/document-types>
- **Előlegszámla** (advance/deposit invoice): `<elolegszamla>true</elolegszamla>`.
- **Végszámla** (final invoice settling the remainder after an előlegszámla):
  `<vegszamla>true</vegszamla>`. **Constraint:** "egy előlegszámlához csak
  egy végszámla állítható ki" — exactly one final invoice per advance
  invoice; no partial (rész)számlák from one előlegszámla, and several
  előlegszámlák cannot be aggregated into one végszámla. Same page.
- **Előleg beszámítása** (deposit set-off): the pairing between the
  végszámla and its előlegszámla happens **via the order number
  (`rendelesSzam`) or explicitly via `<elolegSzamlaszam>`** — XSD comment:
  "ha a végszámlázandó előlegszámla nem azonosítható a rendelésszámmal, akkor
  itt megadhatod az előlegszámla számlaszámát" (if the advance invoice to be
  settled cannot be identified by the order number, give its invoice number
  here). Source of both: the XSD itself,
  <https://www.szamlazz.hu/szamla/docs/xsds/agent/xmlszamla.xsd>. So the ADR
  must put the order number (`rendelesSzam`) on the előlegszámla, or carry
  the előlegszámla's number into the végszámla request.
- **Számla stornó** (void): a separate operation
  (`action-szamla_agent_st`), documented at
  <https://docs.szamlazz.hu/hu/agent/reversing_invoice/request>. Storno
  invoices cannot receive paired transactions via AutoKassza (§6).
- **Helyesbítő számla** (corrective invoice):
  `<helyesbitoszamla>true</helyesbitoszamla>` +
  `<helyesbitettSzamlaszam>`.
- **Invoice from a díjbekérő:** reference the díjbekérő's number in
  `<dijbekeroSzamlaszam>` — a documented API flow with a step-by-step recipe
  ("Díjbekérőre hivatkozás"). Same document-types page.
- **Szállítólevél** (delivery note) can be created via the API but **cannot
  be invoiced or marked spoiled ("rontott") through the Agent** — web UI
  only. Worth knowing, not needed by the ADR flow.

The document-type listing is confirmed on the product page too: "e-számla,
papíralapú számla, nyugta, díjbekérő, szállítólevél, helyesbítő számla,
sztornó számla, előlegszámla, végszámla."
<https://szamlazz.hu/szamla-agent-api>

### 2.1 E-számla vs papíralapú számla (`<eszamla>`)

Verified 2026-12-08.

- `<beallitasok><eszamla>` picks the form: `true` e-számla, `false`
  papíralapú. The e-számla carries KBOSS.hu Kft.'s qualified electronic
  signature; no own certificate.
  <https://docs.szamlazz.hu/hu/agent/generating_invoice/settings_and_rules/document-types>
- A papíralapú számla must be handed over printed (in person or by post);
  emailing it delivers only a copy. An e-számla is delivered by the
  notification email, and its printout is not authentic.
  <https://tudastar.szamlazz.hu/gyik/elkuldhetem-e-mailben-a-papiralapu-szamlat>,
  <https://tudastar.szamlazz.hu/gyik/szamlak-megosztasa-partnerrel>
- The e-számla needs the buyer's consent; for a webshop a clear ÁSZF clause
  accepted at checkout is enough.
  <https://tudastar.szamlazz.hu/gyik/elektronikus-szamla-vevo-beleegyezese>
- Cost: 0 Ft/db in every paid package (#start and up); not available in
  #free. <https://www.szamlazz.hu/elektronikus-szamla>
- A helyesbítő számla cannot change the form; switching a document's form
  takes a stornó plus a new invoice (Számlázz.hu blog, 2026-07-17).
- **Test-account probe (2026-12-08):** the Agent does not enforce form
  consistency — the stornó (`xmlszamlast` has its own `<eszamla>`) and the
  helyesbítő take the form the request asks for, whatever the original's
  (paper → e-stornó, e → paper stornó, paper → e-helyesbítő all accepted).
  E-számlák number in their own series with an `E-` prefix
  (`E-BAB-2026-1`); the queried document reports `<eszamla>3</eszamla>`
  (paper: `1`).

## 3. Payment methods (átutalás ↔ utánvét)

**What the ADR assumes:** the API can set the payment method, and the flow
switches between átutalás (transfer) and utánvét (COD).

**What the official docs say:**

- The payment method is the `<fizmod>` header field — **a free-text string**
  (XSD: `type="string"`, required). The sample XML sends
  `<fizmod>Átutalás</fizmod>`; the docs comment it as "fizetési mód, látható,
  ha a számlát böngészőből készíted" (payment method, shown on the
  document). There is no enum for invoices — the issuer's text is what
  appears. Készpénz (cash), utánvét (COD), átutalás (transfer), bankkártya
  are all just strings the integrator sends.
  <https://www.szamlazz.hu/szamla/docs/xsds/agent/xmlszamla.xsd>
- The payment method recorded **per payment** (credit entry) is likewise free
  text: `<kifizetes><jogcim>készpénz</jogcim>` / `átutalás`.
  <https://docs.szamlazz.hu/hu/agent/credit_entry/xml>
- **Switching after creation: not an API capability.** The Agent's operation
  set is closed (create, storno, credit entry, PDF/XML query, díjbekérő
  deletion, receipt operations, taxpayer query) — there is no "edit issued
  document" operation in the docs. The practical shape for the ADR flow: the
  backend knows the branch before it issues, so it sets `fizmod` correctly at
  creation time; a mismatch afterwards means storno + reissue (which is
  question 12's számla-correction path).
  <https://docs.szamlazz.hu/hu/agent/basics/sending-requests>

## 4. Line items, deadline, prefixes

**What the ADR assumes:** line-itemized payment requests, a configurable
(+3-day) deadline, and invoice prefixes are API-settable.

**What the official docs say:** all three confirmed.

- **Line items (tételek):** `<tetelek><tetel>` is `maxOccurs="unbounded"` —
  a díjbekérő carries the same item structure as an invoice (name, quantity,
  unit, unit price, VAT, amounts, comment). The Agent does **no arithmetic**:
  the caller must send every amount, and the service only validates
  `nettoEgysegar × mennyiseg = nettoErtek` and `nettoErtek + afaErtek =
bruttoErtek` per line (errors 259–264 otherwise).
  <https://docs.szamlazz.hu/hu/agent/generating_invoice/xml>
- **Deadline:** `<fizetesiHataridoDatum>` (payment deadline) is a required
  explicit `date` in the header — the +3 business days is computed by the
  caller and sent as a date. Same XSD.
- **Prefixes (előtagok):** `<szamlaszamElotag>` in the header selects one of
  the prefixes registered in the invoicing account ("A számlázz.hu-ban
  használható Előtagok egyike — Beállítások / Előtagok"). Sending an
  unregistered prefix fails with error 202. The docs explicitly recommend
  separate prefixes to separate sources: "Ha a Számla Agentet több
  webáruházhoz is használod … használj külön számlaszám előtagot
  (`szamlaszamElotag`) mindegyikhez."
  <https://docs.szamlazz.hu/hu/agent/basics/sending-requests>

## 5. The auto-előlegszámla setting — CONTRADICTION

**What the ADR claims:** "Számlázz.hu's auto-előlegszámla is unusable … the
rule is per-account, not per-branch."

**What the official docs say:**

- The on/off switch **"Díjbekérő automatikus számlázása"** is indeed an
  account-level setting (Beállítások / Fiók beállításai / Számlázás
  beállítások, "Díjbekérő beállításai"). When on, a díjbekérő settled by
  online payment or by an AutoKassza-paired transfer automatically produces
  an invoice with paid status, mails the invoice notification, and (if
  "Díjbekérő automatikus törlése" is also on) deletes the díjbekérő.
  <https://tudastar.szamlazz.hu/gyik/dijbekero-szamla-autokassza-kapcsolat>
- **But the document type the auto-invoice gets — előlegszámla or normál
  számla — is configured per invoice prefix, not per account:** in
  Beállítások / Előtagok, each prefix's settings page has its own
  "Díjbekérő automatikus számlázása" dropdown choosing előlegszámla vs
  normál számla. "A beállítást számlatömbönként szabályozhatod a fiók
  beállításaiban." (You can regulate the setting per invoice-number block.)
  <https://tudastar.szamlazz.hu/gyik/dijbekero-automatikus-szamlazasa>
- **CONTRADICTION:** the ADR's premise ("per-account, not per-branch") does
  not hold as stated — the per-prefix setting _is_ a branch lever, because
  the branches can use different prefixes (§4). The full rule set is
  "account-level on/off × per-prefix document type", still not
  per-invoice/per-order. Two caveats survive from the ADR's instinct: the
  auto-invoicing fires only for online-payment or AutoKassza settlements —
  "Ha díjbekérőt kézzel állítasz kifizetettre banki tranzakció párosítás
  helyett, akkor abból a számla nem készül el automatikusan" (a díjbekérő
  manually marked paid produces no automatic invoice);
  <https://tudastar.szamlazz.hu/gyik/hogyan-mukodik-az-autokassza> — and the
  rule applies to _every_ paid díjbekérő using that prefix, which is why the
  branches must be separated by prefix (or the backend issues everything via
  the Agent and leaves the account-level switch off).

## 6. Webhooks / payment events (ADR question 7)

**What the ADR asks:** does Számlázz.hu or AutoKassza expose an API/webhook
for payment pairing or díjbekérő payment events?

**Answer: yes — Számlázz.hu has two push mechanisms, and the IPN is exactly
the missing hook the ADR hoped for.** AutoKassza itself has no standalone
API; it is a feature of the Számlázz.hu account, and its events reach
external systems only through these two channels.

### 6.1 IPN (Instant Payment Notification) — the payment-confirmation hook

- What fires it: "bizonylatok (számla, díjbekérő) kifizetettségéről
  értesítést … kapjon a webáruház" — the webshop receives a notification
  whenever a document's **paid amount changes** (full or partial payment;
  the tudástár adds "nem csak akkor, ha fizetés történik, hanem akkor is,
  ha részteljesítés történik" — also on partial payments). This includes
  the AutoKassza path: AutoKassza pairs the bank line → the díjbekérő's (or
  invoice's) paid amount changes → Számlázz.hu POSTs the IPN.
  <https://docs.szamlazz.hu/hu/agent/credit_entry/other>,
  <https://tudastar.szamlazz.hu/gyik/mi-az-ipn>
- Configuration: a single per-account IPN URL, set at the bottom of
  Fiók beállítások / Számlázás alapadatok
  (<https://www.szamlazz.hu/app/beallitasok-alapadatok/szamla-alapadatok>).
- Shape: HTTP POST, body `application/x-www-form-urlencoded` (the tudástár
  shows the same fields GET-style for readability). Fields:

  | Field                     | Meaning                                                                                |
  | ------------------------- | -------------------------------------------------------------------------------------- |
  | `szlahu_szamlaszam`       | number of the document (invoice, or the díjbekérő itself)                              |
  | `szlahu_dijbekero_szama`  | the parent díjbekérő's number when the invoice was made from one, else empty           |
  | `szlahu_rendelesszam`     | order number, if it appears on the document                                            |
  | `szlahu_bruttovegosszeg`  | gross total of the document                                                            |
  | `szlahu_kifizetettbrutto` | **cumulative** gross paid so far (state, not delta — overwrite, never add)             |
  | `szlahu_fizetesmod`       | payment method of the payment: `kp`, `bankkártya`, `átutalás`                          |
  | `szlahu_kifizdat`         | payment date (YYYY-MM-DD) — **off by default, must be activated via customer support** |

- Díjbekérő specifics: with "Díjbekérő automatikus számlázása" on, the paid
  díjbekérő becomes an invoice and the IPN comes from the invoice
  (`szlahu_szamlaszam` = invoice number, `szlahu_dijbekero_szama` = the
  díjbekérő, `szlahu_rendelesszam` inherited); with the switch off (or a
  manually-paired partial transaction), the IPN comes from the díjbekérő
  itself (`szlahu_szamlaszam` = the díjbekérő number,
  `szlahu_dijbekero_szama` empty).
- Response: HTTP 200 with an irrelevant body. Retry semantics are unusual
  and must shape the receiver: delivery runs every 3 minutes; if the
  receiver returns **any non-200 HTTP status, the IPN is dropped and never
  retried** (the sender records the status code); only a _missing_ HTTP
  response (timeout, refused connection, DNS failure) is retried, up to 11
  attempts total. Queued IPNs are only retried for 5 days. On processing
  failure the correct recovery is to re-query the document via
  `action-szamla_agent_xml`.
- Trust: **the IPN carries no signature or credential.** The docs recommend
  a secret token in the URL (over HTTPS) plus IP allowlisting, and verifying
  by re-querying the document via `action-szamla_agent_xml`. Sender IPs
  (since 2025-08-01): 3.73.214.98, 3.76.149.232, 18.153.156.51.
- The docs page is explicit that the IPN is a **state notification, not an
  event stream**: duplicates collapse (only the newest IPN per document is
  kept), so the receiver must treat `szlahu_kifizetettbrutto` as
  authoritative state.

### 6.2 Pénzügyi adatkapcsolat (online financial data connection) — the raw bank-transaction push

- A registered receiving system can have Számlázz.hu **push** invoice,
  receipt and **bank transaction** data to it: "a Számlák, nyugták és banki
  tranzakciók minden adatát online elküldje valamilyen külső rendszer felé".
  Bank transactions exist from connection version 4.0 and "csak olyan cégek
  számlázási fiókjaiban értelmezhető, ahol aktív autokassza kapcsolat van"
  — only meaningful where an active AutoKassza connection feeds transactions
  into the account. <https://docs.szamlazz.hu/hu/penzugyi-adatkapcsolat/introduction>
- Direction and shape: **PUSH only** — "Nincs lehetőség arra, hogy a fogadó
  rendszer 'lekérdezze' a számlaadatokat" (the receiver cannot poll). One
  HTTP POST per record, `application/xml` UTF-8 body, one record per XML;
  the identification key rides the `X-Szamlazzhu-Key` header (max 40 chars,
  its last 5 characters must match the postfix registered for the receiving
  system). Invoices arrive within 15 minutes of issuance; bank transactions
  arrive batched, periodically; receipts once a day.
  <https://docs.szamlazz.hu/hu/penzugyi-adatkapcsolat/mukodes>
- Bank transaction payload (`banktranz.xsd`): `id`, `bankszamla`,
  `erteknap`, `irany` (BE/KI), `tipus`, `technikai`, `osszeg`, `devizanem`,
  `partner` (name, bank account), `kozlemeny`. **Note: it is the raw
  transaction — there is no díjbekérő/invoice reference field**, so pairing
  results do not ride this channel; the pairing outcome reaches the backend
  via the IPN (§6.1).
  <https://docs.szamlazz.hu/hu/penzugyi-adatkapcsolat/banki-tranzakciok>
- Receiver obligations: HTTP 200 + a correct response XML per the
  operation's XSD (`banktranzvalasz.xsd` for transactions); redirects (302)
  are explicitly unsupported; failed deliveries are retried for 72 hours,
  then the item is parked ("parkolópálya") and never re-sent; a receiver
  that misbehaves for long is deactivated and reactivated only manually by
  Számlázz.hu IT support.
  <https://docs.szamlazz.hu/hu/penzugyi-adatkapcsolat/mukodes>
- Package: the Pénzügyi adatkapcsolat is a **#profi** feature ("Pénzügyi
  adatkapcsolat — #profi — Bizonylatadatok, banki tranzakciók automatikus
  átadása külső programnak"). <https://szamlazz.hu/szamla-agent-api>
  (Kapcsolódó szolgáltatásaink section). AutoKassza itself requires
  **#digital** or above. <https://szamlazz.hu/autokassza>

### 6.3 Search trail for a standalone AutoKassza API (negative result)

AutoKassza is **not a separate product with its own developer surface** — it
is Számlázz.hu's bank-integration feature, operated under Számlázz.hu's MNB
AISP license (<https://szamlazz.hu/autokassza>). What was checked:

1. Web search "docs.szamlazz.hu Számla Agent API dokumentáció" and
   "szamlazz.hu API v3 számlaagent dokumentáció" — no separate AutoKassza
   docs surfaced; docs.szamlazz.hu has exactly four sections (Számla Agent,
   PHP API, Pénzügyi adatkapcsolat, Megbízott számlakibocsátás) and no
   AutoKassza section. Nothing to fetch beyond the Pénzügyi adatkapcsolat.
2. Web search "autokassza.hu dokumentáció banki tranzakció párosítás
   díjbekérő" — only Számlázz.hu-owned pages (tudastar articles,
   szamlazz.hu/autokassza) and bank partner pages (K&H, Raiffeisen, MagNet)
   describing the same feature. No developer API.
3. Web search "\"autokassza\" API webhook integráció fejlesztőknek" — the
   only developer-facing mentions are the Számla Agent API and the Online
   adatkapcsolat links in the szamlazz.hu footer; the official WooCommerce
   plugin page confirms the integration mechanism is the IPN: "A
   Számlázz.hu-s Autokassza funkció segítségével a díjbekérő
   kifizetettségéről értesítést kaphat a webáruház"
   (<https://wordpress.org/plugins/integration-for-szamlazzhu-woocommerce>).
4. Checked <https://docs.szamlazz.hu/hu/agent/basics/sending-requests> (the
   complete operation table) — no bank-transaction or pairing endpoint
   exists in the Számla Agent itself; transaction data flows out only via
   the Pénzügyi adatkapcsolat push.

**Conclusion:** for the ADR's question 7 the answer is "yes, via Számlázz.hu
IPN" — an AutoKassza-paired transfer on a díjbekérő produces an IPN POST to
the webshop, carrying the díjbekérő number, order number, cumulative paid
amount and payment method. There is no AutoKassza-native API or webhook, and
no polling API for transaction-pairing events (the Pénzügyi adatkapcsolat
pushes raw transactions and cannot be polled).

### 6.4 AutoKassza pairing requirements (grounded 2026-12-06)

Verified 2026-12-06 (every tudastar/docs page below was fetched that day).
Answers: what AutoKassza needs to pair (párosít) an incoming bank transfer
with a díjbekérő/invoice, what happens to lines it cannot pair, and what the
customer e-mail instruction about the közlemény is worth against that.

Production observations, both from the live account on 2026-12-06:

1. **Pairing keyed on the díjbekérő number.** The Befizetések page of invoice
   BABW-2026-4 (the auto-invoice of díjbekérő D-BABW-46) shows the payment's
   panel verbatim: "Összepárosítás adatai — Összepárosítva: díjbekérő száma a
   közleményben – D-BABW-46 — Összepárosította: Számlázz.hu autokassza —
   Összepárosítás dátuma: 2026.12.04." The buyer had typed the díjbekérő's
   number into the közlemény, not the order code our e-mail instructs.
2. **Számlázz.hu's own notification e-mail instructs the document number.**
   The document-notification e-mail the account sends with each issued
   document (observed with invoice BABW-2026-5) contains, verbatim: "A
   rendelésedhez kapcsolódó bizonylatot csatoltan küldjük. Amennyiben a
   dokumentum alapján átutalás szükséges, kérjük, hogy az utalás során a
   közlemény rovatban a számla sorszámat tüntesd fel. BABW-2026-5". The
   díjbekérő/invoice PDF itself carries no such instruction (confirmed on the
   account's documents). So the buyer holds two instructions — ours ("put
   only the order code") and Számlázz.hu's ("put the document number") — and
   the observed buyer followed Számlázz.hu's.

What the docs ground:

- **Pairing keys and priority order:** "Az autokassza az alábbi adatokat
  ellenőrzi az utalás közleményében, és ebben a sorrendben vizsgálja meg
  azokat: kifizetetlen számla száma, nyitott díjbekérő száma, vagy
  számlán/díjbekérőn található rendelésszám, partner azonosító" — unpaid
  invoice number, open díjbekérő number, order number printed on the
  invoice/díjbekérő, partner ID, in this order. Pairing works with "kimenő és
  bejövő számlákkal egyaránt" and "díjbekérővel"; "A sztornó és sztornózott
  számlához tranzakció nem párosítható".
  <https://tudastar.szamlazz.hu/gyik/hogyan-mukodik-az-autokassza>
- **Exact and separated:** "A számlasorszámot vagy a számlán szereplő
  rendelésszámot pontosan és teljes terjedelmében kell megadni a
  közleményben"; "Az algoritmus számára az ideális, ha a megadott adatok
  teljes hosszukban, szeparáltan szerepelnek az utalás közleményében."
  Separators: whitespace, `|`, `,`, `;`, `:`, `.` — "A párosítás nem lesz
  sikeres, ha a helyes számlaszám vagy rendelésszám egy folyószöveg része,
  és nincs elszeparálva". A hyphen-less number is still tried ("a rendszer
  megpróbálja ezt az egyszerűsített formát is egyeztetni"). Several documents
  can settle on one transfer: "egy tranzakció több számlát/díjbekérőt is
  kiegyenlíthet. Ehhez az kell, hogy pontosan felismerhető legyen a
  közleményben ezeknek a bizonylatonak a száma és stimmeljen a matek".
  <https://tudastar.szamlazz.hu/gyik/hogyan-mukodik-az-autokassza>,
  <https://tudastar.szamlazz.hu/gyik/autokassza-beerkezo-fizetes-szamla-automatikus-parositas>
- **The order number IS a documented pairing key.** The dedicated FAQ lists
  three conditions for automatic pairing: "1. A díjbekérő/számla sorszáma
  szerepeljen a közleményben. 2. A díjbekérő kiállításakor a „Rendelésszám"
  mezőben adj meg egy állandó azonosítót (pl. ha tagsági kártyát használnak a
  vevőid, annak számát), amit a vevőd rögzít az átutalás közleményében. Ez
  esetben fontos, hogy kapcsold ki az ismétlődő rendelésszám figyelés
  opciót! 3. A partner törzsben rögzítsd az ügyfeleidet és ott az
  „Azonosító" mezőben adj meg egy állandó azonosítót…" — framed for fixed
  recurring fees, where "nem előnyös a díjbekérő vagy számla sorszám, ami
  mindig változik". Our díjbekérők carry the unique order code as
  `rendelesSzam`, so condition 2 holds for us; the marketing page agrees at
  summary level: "amikor ügyfeled utal, a közleményben szerepelnie kell a
  számla/díjbekérő sorszámnak vagy a rendelésszámnak"
  <https://szamlazz.hu/autokassza>. **UNVERIFIED (no production datapoint):**
  an order-code-only közlemény has not yet been observed pairing in our
  account — the docs say it works, nothing observed. Also **UNVERIFIED:** how
  the "Rendelésszám ismétlődés tiltása" guard (§8) interacts with the
  `rendelesSzam` the auto-invoice inherits from its díjbekérő.
  <https://tudastar.szamlazz.hu/gyik/autokassza-beerkezo-fizetes-szamla-automatikus-parositas>
- **Fallback when the közlemény is empty or unusable — bank-account history,
  not name/amount matching:** "Ha az átutalás közlemény mezője üres (vagy nem
  feldolgozható tartalmú), a rendszer megnézi, hogy korábban erről a
  bankszámlaszámról utaltak-e már." … "az átutaló bankszámlaszáma alapján
  beazonosítjuk a vevőt, és kifejezetten ehhez a vevőhöz keresünk nyitott
  számlákat és díjbekérőket." Windows: "Közlemény alapján automatikusan
  párosítunk 90 napnál nem régebbi tranzakciót, és maximum 90 napos
  számlákkal"; "Csak partner alapján 14 napra visszamenőleg történik
  párosítás, ha közlemény alapján sikeres párosításra nincs lehetőség."
  Amount is a constraint, not a signal: a short transfer pairs as partial
  payment only if the közlemény identifies exactly one **számla**
  ("díjbekérőre ez nem vonatkozik"), and a transfer equal to a partially paid
  invoice's original total is left for manual pairing "biztonsági okokból".
  Timing: "A banki tranzakciók átadása nem azonnali. … az autokassza akár 24
  órán belül elvégzi a párosítást."
  <https://tudastar.szamlazz.hu/gyik/hogyan-mukodik-az-autokassza>
- **Unpaired lines — daily e-mail + manual pairing in the UI:** "Rendszerünk
  minden nap automatikus tájékoztató e-mailt küld azokról a tranzakciókról,
  melyeket a rendszer nem tudott bizonylathoz párosítani"; unpaired
  transactions sit in the Bank / Banki tranzakciók menu (fetched 30/60/90
  days back, bank-dependent). Manual pairing searches by the full document
  number or by the buyer name as printed on the invoice ("ne azt, ami a
  tranzakciónál látható"); several documents are paired one-by-one. Pairing
  fails if the document already has a manually recorded payment ("töröld,
  így párosítható a tranzakció") or currencies differ ("Zárd ki a
  tranzakciót és rögzíts jóváírást manuálisan").
  <https://tudastar.szamlazz.hu/gyik/banki-tranzakciok-manualis-parositasa>
- **Manual UI pairing is still a pairing.** Card transactions arriving
  through autokassza are assigned "manuális párosítással" — UI pairing is
  part of the AutoKassza flow — and the only stated auto-invoicing exclusion
  is the other path: "Ha díjbekérőt kézzel állítasz kifizetettre banki
  tranzakció párosítás helyett, akkor abból a számla nem készül el
  automatikusan." <https://tudastar.szamlazz.hu/gyik/hogyan-mukodik-az-autokassza>.
  **UNVERIFIED (no verbatim statement):** whether a UI-manually paired
  díjbekérő fires the auto-invoicing switch (§5) exactly like an automatic
  pairing. The IPN itself is source-agnostic — "A beállítást követően a
  Számlázz.hu minden esetben nyugtázó üzenetet küld a webáruház felé, ha egy
  díjbekérő/számla kifizetettségi információi megváltoztak"
  <https://tudastar.szamlazz.hu/gyik/mi-az-ipn> — so any pairing that changes
  paid status should fire it. A failed díjbekérő pairing mails the account
  with the subject "Számlázz.hu - Díjbekérő automatikus párosítása
  meghiúsult".
- **Where the buyer's instruction comes from:** Számlázz.hu's per-document
  notification e-mail is the instruction (observation 2 above); the PDF has
  none. The buyer portal's Banki átutalás view shows "a manuális átutaláshoz
  szükséges pontos fizetési adatokat és a bankszámlaszámot"
  <https://tudastar.szamlazz.hu/gyik/hogyan-fizet-a-vevom>; **UNVERIFIED:**
  whether that view prefills or names the közlemény content. For its own
  subscription-fee díjbekérő, Számlázz.hu likewise instructs a
  document-specific identifier: "mindig a rendszer által megadott, P-kezdetű
  azonosítót tüntesd fel pontosan és más információtól elkülönítve az utalás
  közleményében"
  <https://tudastar.szamlazz.hu/gyik/atutalasos-fizetes-kozlemeny>. The
  marketing page's tolerance example — the "ABC-2019-13" díjbekérő is found
  even when the közlemény says "Díjbekérő száma: abc 2019 13"
  <https://szamlazz.hu/autokassza> — matches the tudastar simplified-form
  rule; its case-insensitivity is a marketing claim only.
- **Net implication:** Számlázz.hu itself already instructs buyers to put the
  document number in the közlemény (observation 2), and the only pairing
  observed in production keyed on the díjbekérő number (observation 1). The
  order code is a documented but lower-priority alternative that has not been
  observed in our account. So our instruction ("only the order code")
  conflicts with Számlázz.hu's own e-mail in the same buyer's inbox, and the
  díjbekérő number is the stronger, higher-priority key. **Timing constraint
  for changing our instruction:** the shop's transfer-details e-mail is sent
  around order placement, while the díjbekérő's number only exists once the
  Agent has issued it — a concrete-number instruction is not always available
  at compose time, so naming the number either comes from Számlázz.hu's own
  notification e-mail (which already does this) or must stay generic.
  Recommendation is left to the parent session; the remaining UNVERIFIED
  items (portal közlemény prefill; UI-manual pairing → auto-invoice + IPN;
  order-code-only közlemény datapoint) are test-account checks.

## 7. NAV / online számla and the 27% ÁFA

**What the ADR asks:** where NAV/online-számla reporting and the 27% ÁFA
setup interact with the flow; does a Barion-card payment change what the
invoice must show?

**What the official docs say:**

- **NAV reporting is automatic once the account is connected:** Számlázz.hu
  "átvállalja … a számla- és nyugta-adatszolgáltatási kötelezettség terhét"
  and submits issued invoices to the NAV Online Számla system — the account
  owner creates a NAV technical user and connects it once (step-by-step
  guide at <https://szamlazz.hu/nav-online-szamlazas-regisztracios-segedlet>).
  Delivery status is visible per invoice and in the account's notifications;
  failures have a dedicated troubleshooting article.
  <https://tudastar.szamlazz.hu/gyik/nav-online-szamla-adatszolgaltatas>,
  <https://szamlazz.hu/nav-online-szamlazas>
- The Agent request carries the escape hatch for foreign VAT: the XSD's
  `<eusAfa>` flag — "A számla nem magyar áfát tartalmaz, Online Számla
  adatküldés nem szükséges" (the invoice contains non-Hungarian VAT; Online
  Számla submission is not required). Same XSD.
- **Payment method on the invoice:** the invoice shows and reports whatever
  `fizmod` string the issuer sends (§3) — a Barion-card payment does not
  force anything beyond that choice; nothing in the Számlázz.hu docs ties
  the funding source of the money to a mandatory invoice field. **UNVERIFIED
  beyond Számlázz.hu:** whether NAV's own Online Számla spec constrains the
  fizetési mód value for card payments was not researched here (that is a
  NAV specification question, not a Számlázz.hu one).
- **27% ÁFA:** it is simply the per-line `<afakulcs>27</afakulcs>` value the
  caller sends; valid Hungarian rates include `0`, `5`, `18`, `27`, `AAM`,
  `TAM`, `K.AFA`, `F.AFA` (error 553 lists them). The Agent computes
  nothing (§4), so the 27% default lives entirely in the backend's invoice
  builder. VAT-rate guidance:
  <https://docs.szamlazz.hu/hu/agent/generating_invoice/settings_and_rules/vat-rates>

## 8. What the ADR missed

- **Marking a document paid via the API exists — for díjbekérők too.** The
  credit-entry operation (`action-szamla_agent_kifiz`, `xmlszamlakifiz.xsd`)
  searches "saját kiállított (kimenő) bizonylatok között … számlák és
  díjbekérők között" when `adoszam` is omitted, and takes one or more
  `<kifizetes>` entries (date, `jogcím` = payment method, amount, optional
  description). The `additiv` flag decides whether previous credit entries
  survive ("ha true, a korábbi jóváírások megmaradnak") or are replaced.
  <https://docs.szamlazz.hu/hu/agent/credit_entry/xml>
- **Per-document status polling exists.** `action-szamla_agent_xml` returns
  the full document XML, including the document type code (`<alap><tipus>`:
  `SZ` számla, `ES` előlegszámla, `VS` végszámla, `HS` helyesbítő, `SS`
  sztornó, `JS` jóváíró számla, `D` díjbekérő, `SL` szállítólevél), the
  payment deadline, `fizmod`, the currency (`<alap><devizanem>`: `Ft` for a
  forint document — observed 2026-12-07 on the live account — and the ISO
  code, e.g. `EUR`, otherwise), and the `<kifizetesek>` block (each recorded
  payment with date, method, amount). Lookup is by invoice number, order
  number, or the `szamlaKulsoAzon` external ID set at creation (error 7 if
  unknown). **No list/search endpoint exists** — polling is per known
  document only. <https://docs.szamlazz.hu/hu/agent/querying_xml/response>
- **`<fizetve>` and `<fizetendoKorrekcio>`:** an invoice can be created
  already marked paid (`<fizetve>true</fizetve>`) and the payable amount can
  be corrected (`<fizetendoKorrekcio>`) — both from the XSD. Relevant for
  the "invoice issued after a recorded Barion payment" branch.
- **External correlation ID:** `<szamlaKulsoAzon>` lets the backend stamp
  its own ID on the document at creation and query by it later — the
  natural carrier for the Vendure order/payment reference. (Same XSD.)
- **Bilingual invoices:** `<szamlaNyelve>` accepts 14 languages including
  `en` (`hu, en, de, it, ro, sk, hr, fr, es, cz, pl, bg, nl, ru, si`). Same
  XSD. Foreign-currency invoices carry `arfolyam`/`arfolyamBank` with
  automatic MNB rate pickup.
- **Order-number duplicate protection:** with the account setting
  "Rendelésszám ismétlődés tiltása" on, a repeated `rendelesSzam` fails with
  errors 71/152 — a ready-made idempotency guard for automated issuing.
  <https://docs.szamlazz.hu/hu/agent/basics/error-handling>
- **Számlázz.hu's own online payment already speaks Barion.** The "Online
  fizetés" feature (from #digital) lets the buyer pay the account's
  receivables by card through **SimplePay or Barion** ("online bankkártyás
  fizetés vevőidnek (SimplePay, Barion)"), and a díjbekérő settled that way
  triggers the same auto-invoicing and IPN path as an AutoKassza pairing
  (§5). A "thin" alternative to a custom Barion integration — the backend
  would get the payment event via IPN instead of a Barion callback — at the
  cost of leaving the checkout redirect/UX to Számlázz.hu's flow. The ADR
  does not mention this option.
  <https://szamlazz.hu/autokassza>,
  <https://tudastar.szamlazz.hu/gyik/dijbekero-szamla-autokassza-kapcsolat>
- **The buyer notification email (számlaértesítő) is controllable from the
  API** — grounding for `sendEmail`, `emailTargy`/`emailSzoveg`,
  `emailReplyto`, the account-side templates and the language behavior lives
  in §9.
- **Courier data on the invoice:** the optional `<fuvarlevel>` block accepts
  GLS among the carriers (`futarSzolgalat`: TOF, PPP, SPRINTER, FOXPOST,
  MPL, GLS) — a way to print the parcel number on the invoice, adjacent to
  ADR 0018. Same XSD.
- **Agent pricing tier matters for volume:** §1's tiered fee applies on top
  of the account package; at babasarok's expected volume (tens of invoices
  monthly) the 1–50 tier (2 690 Ft + áfa/hó) applies.
  <https://szamlazz.hu/szamla-agent-api>

## 9. The buyer notification email (számlaértesítő) — account-side and per-request control

Verified 2026-12-06 (every page below was fetched on that date). Answers: how
much of the buyer-facing email that Számlázz.hu sends on issuance can be
shaped at the account level vs per API request, and what is language-aware.
Remaining unknowns are listed in §9.8 and need a test-account check
(test-account notifications arrive at the account's own email address, which
makes them easy to observe — see §9.1).

### 9.1 When the Agent sends one, and how to suppress it

- The notification goes out immediately after the document is created iff
  `<vevo><email>` is filled and `<sendEmail>` is `true` or omitted; multiple
  recipients ride the same field, comma-separated. Send is suppressed by: no
  `<email>`, `<sendEmail>false</sendEmail>`, or a preview-only request
  (`<elonezetpdf>true</elonezetpdf>` — no document is created then anyway).
  <https://docs.szamlazz.hu/hu/agent/generating_invoice/settings_and_rules/email-notification>,
  <https://tudastar.szamlazz.hu/gyik/automatikus-szamlazas-automatikus-ertesito-kuldes>
- **Díjbekérő and szállítólevél work the same way** ("ugyanígy működik,
  ilyenkor díjbekérő-, illetve szállítólevél-értesítőt küldünk") — the
  díjbekérő is the same `xmlszamla` request, so its notification obeys the
  same `sendEmail`. Same tudastar page.
- If the email cannot be sent (e.g. invalid address), the document is still
  created, the Agent response signals it with **error code 56**, and the
  account's email address gets a failure notice; the fix is resending the
  notification from the account, not resubmitting the request. Same tudastar
  page.
- **Test account:** the notification is sent, but to the email address
  configured on the test account — not the buyer's address from the XML.
  Same tudastar page;
  <https://docs.szamlazz.hu/hu/agent/generating_invoice/settings_and_rules/email-notification>.

### 9.2 Account-side templates (Beállítások / Fiók beállításai / Számlaértesítő sablonok)

- One template per notification **type**, not one for all documents. The
  tudástár lists 7 types (számlaértesítő, számla fizetési emlékeztető,
  számla fizetési felszólítás, díjbekérő értesítő, díjbekérő emlékeztető,
  szállítólevél értesítő, köszönőlevél) at
  <https://tudastar.szamlazz.hu/gyik/ertesito-beallitas-es-kuldes>, while
  <https://tudastar.szamlazz.hu/gyik/szamlaertesito-mukodese> lists the same
  **plus nyugtaértesítő** (8). The two pages disagree; what matters here:
  **there is no stornó template** — stornó uses the Számlaértesítő one
  (§9.4). The reminder/felszólítás/köszönőlevél types are for the
  later/manual sending flows (the system proposes the most fitting type from
  the document's paid status and due date).
  <https://tudastar.szamlazz.hu/gyik/szamlaertesito-mukodese>
- Every type ships with a default text, editable via the pencil icon; the
  defaults exist in **15 languages** matching the `szamlaNyelve` values;
  **custom texts are not auto-translated** — the account must write each
  language itself. <https://tudastar.szamlazz.hu/gyik/ertesito-beallitas-es-kuldes>
- Templates are **stored per language** ("A fiókod sablonjai nyelvenként
  külön tárolódnak"); the language is chosen on the templates page via the
  **Értesítő nyelve** field.
  <https://tudastar.szamlazz.hu/gyik/szamlaertesito-targya-es-szovege>
- **Sender address:** notifications always go out from an `@szamlazz.hu`
  address (e.g. `cegnev@szamlazz.hu`); only its local part is customizable
  and only before the first ever send (later changes only via customer
  support). The sender **display name is always the business's name**
  ("Feladó neve: Mindig a vállalkozásod neve" — not configurable). Replies
  to the sender address are auto-forwarded to the business's contact email.
  <https://tudastar.szamlazz.hu/gyik/szamlaertesito-mukodese>
- **Reply-to (account side):** configurable per account ("Válasz e-mail
  cím" in Beállítások / Fiók beállításai / Számlaértesítő beállítások);
  without it, replies land on the `@szamlazz.hu` sender and get forwarded.
  Same page. The per-request `emailReplyto` (§9.3) overrides this per email.
- **BCC:** a copy address can be set in the same menu (email-address field
  available since 2025-07-23) and applies to Agent-sent notifications too.
  <https://tudastar.szamlazz.hu/gyik/szamlaertesito-mukodese>,
  <https://tudastar.szamlazz.hu/gyik/automatikus-szamlazas-automatikus-ertesito-kuldes>

### 9.3 Per-request override — the XSD fields and their precedence

- **Grounding:** the `<elado>` block of
  <https://www.szamlazz.hu/szamla/docs/xsds/agent/xmlszamla.xsd> carries
  `emailReplyto`, `emailTargy`, `emailSzoveg` — each `type="string"`,
  `minOccurs="0"`, `maxOccurs="1"`, **no length restriction in the XSD**.
  The storno request schema
  <https://www.szamlazz.hu/szamla/docs/xsds/agentst/xmlszamlast.xsd> (note
  the `agentst` path) declares the same three elements the same way, with
  its `<elado>` block itself optional. There is **no separate díjbekérő
  XSD** (`xmlszamlad.xsd` does not exist — 404): the díjbekérő is the same
  `xmlszamla` request with `<dijbekero>true</dijbekero>`, so it carries the
  same fields.
- **Precedence, verified** ("A rendszer ebben a sorrendben keresi a tárgyat
  és a szöveget"):
  1. the request XML — `emailTargy`/`emailSzoveg` if filled;
  2. the account template saved **for the document's language**;
  3. Számlázz.hu's default text, in the document's language.
     Subject and body are decided **independently** — a request with only
     `emailTargy` filled gets a custom subject and a template body.
     <https://tudastar.szamlazz.hu/gyik/szamlaertesito-targya-es-szovege>
- **`emailReplyto`** overrides the account reply address for that one email;
  if empty, the account's configured reply address applies.
  <https://tudastar.szamlazz.hu/gyik/automatikus-szamlazas-automatikus-ertesito-kuldes>
- The override is per request only — nothing is written back to the account
  templates, and the account BCC still applies. Sources:
  <https://tudastar.szamlazz.hu/gyik/szamlaertesito-targya-es-szovege>,
  <https://tudastar.szamlazz.hu/gyik/automatikus-szamlazas-automatikus-ertesito-kuldes>
- **No per-request email-template selector exists.** The only `sablon` field
  in the request XSD, `<szamlaSablon>`, selects the PDF layout
  (`SzlaMost`/`SzlaAlap`/…), not the email; which email template applies is
  decided by document kind + document language (§9.4, §9.6). XSD;
  <https://docs.szamlazz.hu/hu/agent/generating_invoice/settings_and_rules/invoice-template>

### 9.4 Dynamic labels inside Agent-supplied `emailTargy`/`emailSzoveg` — VERIFIED

- The open question resolves positively: **the same dynamic labels and
  BBCode work in Agent-supplied text as in the account templates.** The
  tudástár's Agent article says "Az egyedi szövegben ugyanazokat a
  lehetőségeket használhatod, mint a fiókod sablonjaiban" (labels `[vevőneve]`,
  `[számlaszám]`, `[összeg]`, `[határidő]` given as examples) and its
  official sample uses them inside the request:
  `<emailTargy>[számlaszám] számla a [cégnév] cégtől</emailTargy>`.
  <https://tudastar.szamlazz.hu/gyik/szamlaertesito-targya-es-szovege>
- Labels also work **in the subject — except the payment link**:
  `[paylink=…]` is body-only, and it renders **only if the buyer exists in
  the account's Partners list** (partneradatok). Same page. For the shop
  this ties into §8's `azonosito` warning: buyers must actually be saved as
  partners for the paylink to appear.
- The full label set (`[bankszámlaszám]`, `[bank]`, `[fizmod]`, `[határidő]`,
  `[kelt]`, `[nettó]`, `[összeg]`, `[paylink=…]`, `[rendelésszám]`,
  `[számlaszám]`, `[tartozás]`, `[vevőneve]`, `[cégnév]`) and BBCode
  (`[b]`, `[i]`, `[u]`, `[h1]–[h6]`, `[a=url]`) is documented for the
  notification editor/templates; the Agent docs' own `emailTargy`/
  `emailSzoveg` section points integrators to that article ("További
  dinamikus mezőkről (pl. számlaszám beillesztése az e-mail szövegbe)").
  <https://tudastar.szamlazz.hu/gyik/szamlaertesito-egyedi-mezok>,
  <https://docs.szamlazz.hu/hu/agent/generating_invoice/settings_and_rules/email-notification>
- `[kelt]`/`[határidő]` **date format follows the invoice's language**;
  an extra `[br]` label is accepted in `emailSzoveg` besides manual newlines.
  <https://tudastar.szamlazz.hu/gyik/szamlaertesito-egyedi-mezok>,
  <https://tudastar.szamlazz.hu/gyik/szamlaertesito-targya-es-szovege>
- Consequence for the payment-branch problem: a per-request
  `emailTargy`/`emailSzoveg` can say "Az átutalást a [bankszámlaszám]
  bankszámlaszámra várjuk" for átutalás documents and something
  Barion/COD-appropriate for the others, while `[fizmod]`,
  `[összeg]`, `[határidő]`, `[számlaszám]` etc. keep injecting the
  document's real data. The backend chooses the branch text at creation
  time, exactly like `fizmod` (§3).

### 9.5 Per-kind behavior

- **Template per kind, verified:** with the XML fields empty — díjbekérő →
  the **Díjbekérő értesítő** template; szállítólevél → **Szállítólevél
  értesítő**; **számla and sztornó számla → the Számlaértesítő template**
  ("számlánál és sztornó számlánál: a Számlaértesítő sablon").
  `emailTargy`/`emailSzoveg` are honored for díjbekérő, szállítólevél and
  Agent storno requests alike.
  <https://tudastar.szamlazz.hu/gyik/szamlaertesito-targya-es-szovege>
- **`sendEmail=false` suppresses the notification** on the `xmlszamla`
  request — which covers díjbekérő, előlegszámla, végszámla, helyesbítő
  (one schema, one flag, §2). Verified. Same tudastar page as §9.1.
- **Storno:** `xmlszamlast.xsd` has **no `sendEmail` element** and its
  `<vevo>` block only carries `email`/`adoszam`/`adoszamEU`. No fetched
  page states when the Agent storno mails the buyer. **UNVERIFIED —
  test-account check:** does a storno request with `<vevo><email>` set mail
  automatically, and is it suppressible at all?
- **UNVERIFIED — test-account check:** whether előlegszámla/végszámla
  resolve to the Számlaértesítő template (the tudástár sentence names only
  "számla" and "sztornó számla"; both advance/final types ride the same
  request schema, so it is the plausible reading).

### 9.6 Language handling

- `szamlaNyelve` decides more than the PDF: "A megadott nyelv nemcsak a
  bizonylat szövegét határozza meg, hanem az automatikus számlaértesítő
  e-mail szövegét és a vevői fiókoldal megjelenítési nyelvét is."
  <https://docs.szamlazz.hu/hu/agent/generating_invoice/settings_and_rules/invoice-template>;
  the older-but-live docs page says the same ("A bizonylat nyelvének
  megfelelő alapértelmezett számlaértesítő és vevői fiók fog kimenni,
  illetve megjelenni") —
  <https://docs.szamlazz.hu/hu/agent/generating_invoice/other>
- Template selection by language, verified: "Ha az XML-ben nincs tárgy vagy
  szöveg, a számla nyelvének megfelelő sablon megy ki, angol számlához
  például az angol." And the fallback is the default text, not a
  wrong-language custom template: "ha a számla nyelvére nincs saját
  sablonod, a Számlázz.hu alapértelmezett szövege megy ki, a számla
  nyelvén." <https://tudastar.szamlazz.hu/gyik/szamlaertesito-targya-es-szovege>
- Agent-supplied `emailTargy`/`emailSzoveg` pass through **unchanged
  regardless of language**: "Az XML-ben küldött szöveg viszont nyelvtől
  függetlenül változatlanul kerül a levélbe. Ha több nyelven számlázol, a
  webáruházad mindig a vevő nyelvén küldje az emailTargy és emailSzoveg
  mezőt." Same page. So `szamlaNyelve=en` documents must get their English
  subject/body from the backend — Számlázz.hu will not translate them.
- The buyer portal renders in the document's language (docs pages above),
  and label date formats follow it too (§9.4).
- **UNVERIFIED — test-account check:** the fixed chrome around the template
  (subject prefix on default texts, the footer, the big button label). The
  button label is known to vary by **online-payment availability**
  ("Tovább a fizetéshez" vs "Letöltöm a számlát" —
  <https://tudastar.szamlazz.hu/gyik/mi-az-a-vevoi-szamlafiok>); no fetched
  page states its localization, though defaults exist per language, so it
  is expected to follow `szamlaNyelve`.

### 9.7 vevői fiók link (buy-side context)

- Both the invoice and the storno responses return the buyer-portal URL:
  header `szlahu_vevoifiokurl` ("ha be van kapcsolva") and `<vevoifiokurl>`
  in the `valaszVerzio=2` XML response.
  <https://docs.szamlazz.hu/hu/agent/generating_invoice/response>,
  <https://docs.szamlazz.hu/hu/agent/reversing_invoice/response>
- The integrator never writes the document link into the email text: "a
  levél szövege alá a rendszer egy gombot tesz" — the portal button is
  added automatically. If the portal is unusable or the account setting
  **"A számlaértesítő e-mailhez csatoljuk a számla PDF-et"** is on, the PDF
  rides the email as an attachment instead.
  <https://tudastar.szamlazz.hu/gyik/szamlaertesito-targya-es-szovege>
- **Login-free, public link:** the notification's unique link grants access
  "bejelentkezés nélkül"; the elérhetőség is a "publikus, megosztható link"
  — anyone holding it can view that buyer's documents.
  <https://tudastar.szamlazz.hu/gyik/hogyan-fizet-a-vevom>,
  <https://tudastar.szamlazz.hu/gyik/mi-az-a-vevoi-szamlafiok>
- Scoping: the buyer sees only the documents of the issuer whose
  notification they opened (other issuers' documents arrive via separate
  links). The fiók exists per **partner record** — created in
  Beállítások / Partnerek, or automatically after issuing when
  **"Vevő adatainak megjegyzése"** is on in Számlázás beállítások.
  <https://tudastar.szamlazz.hu/gyik/mi-az-a-vevoi-szamlafiok>,
  <https://tudastar.szamlazz.hu/gyik/hogyan-jon-letre-a-vevoi-szamlafiok>
- The buyer can: view the document (Megnézem), download the PDF, start an
  online card payment (**Fizetés indítása** — only when online payment is
  configured at the document's prefix, Beállítások / Előtagok), and view
  bank-transfer details including the account number (**Banki átutalás**);
  earlier documents via "Vissza a számlákhoz".
  <https://tudastar.szamlazz.hu/gyik/hogyan-fizet-a-vevom>
- The portal is on by default; **#free cannot turn it off**;
  #start/#digital/#profi can (then notifications attach the PDF, and
  in-portal online payment is gone with it).
  <https://tudastar.szamlazz.hu/gyik/mi-az-a-vevoi-szamlafiok>,
  <https://tudastar.szamlazz.hu/gyik/hogyan-jon-letre-a-vevoi-szamlafiok>

### 9.8 Open items — verify on the test account

1. Agent storno notification trigger (no `sendEmail` in the storno XSD —
   does `<vevo><email>` alone mail the buyer? §9.5).
2. Előlegszámla/végszámla template resolution (§9.5).
3. `[paylink=…]` rendering conditions in Agent-supplied body text (Partner
   requirement, §9.4).
4. Localization of the fixed email chrome in English documents (§9.6).

All four are observable without a real buyer: test-account notifications
land in the account's own mailbox (§9.1).

## Implications for ADR 0021

- **Question 4 has a de-facto answer: everything the flow needs exists.**
  Díjbekérő, előlegszámla, végszámla (one-to-one with its előlegszámla, with
  set-off pairing via `rendelesSzam` or `elolegSzamlaszam`), stornó,
  line-itemized documents, an explicit `fizetesiHataridoDatum`, and
  registered prefixes selectable via `szamlaszamElotag`. Payment method is
  set at creation only — no edit-after-issue — so the átutalás ↔ utánvét
  choice must be made by the backend before issuing, not corrected after.
- **Question 5's premise needs revision (CONTRADICTION):** the
  auto-előlegszámla choice is **per prefix**, not per account — separate
  prefixes per branch make the auto-invoice type a branch property. The
  on/off switch stays account-level and only fires on AutoKassza/online
  settlements, so "backend issues everything via the Agent" remains the
  cleaner default; prefixes remain the branch marker either way.
- **Question 7 has a de-facto answer: listen via IPN.** The IPN covers
  díjbekérő _and_ invoice payment events, including partial payments and
  AutoKassza pairings, and carries the order number — enough to record the
  payment on the Vendure order automatically (question 8's first branch).
  Its trust model (unsigned POST, drop-on-non-200, cumulative amount) and
  the need to verify via `action-szamla_agent_xml` are design inputs. The
  Pénzügyi adatkapcsolat (#profi) is a second, heavier channel for raw bank
  transactions — not needed if the IPN is adopted.
- **Question 6 (NAV) is largely settled:** reporting is automatic after the
  one-time NAV user connection; 27% is a per-line value the backend sends;
  a Barion payment changes only the `fizmod` string the backend chooses.
- **A new option entered the design space:** Számlázz.hu's own online
  payment runs on Barion and auto-completes the díjbekérő → invoice → IPN
  chain — worth weighing against building the custom Vendure Barion handler
  before question 9–15 work starts.

# Követés a weboldalunkon

> Ez a fájl a [tracking.md](tracking.md) magyar fordítása; a mérvadó változat az
> angol eredeti. A részletes műszaki specifikáció a
> [docs/specs/consent-tracking.md](specs/consent-tracking.md) fájlban található.

Mit rögzít ez a weboldal a látogatóiról, mely cégekhez kerülnek ezek az adatok,
és mikor. Ügyfeleknek és marketingkollégáknak írtuk – nem kell hozzá technikai
háttér.

## A lényeg röviden

- **Hozzájárulás alapú működés:** egyetlen követőkód sem töltődik be addig, amíg
  a cookie-hozzájárulási bannerben (`ConsentBanner.svelte`) nem döntesz.
  Elfogadhatsz mindent, elutasíthatsz mindent, vagy külön-külön kapcsolhatod az
  **analitikai** (GA4 a Google Tag Manageren keresztül) és a **marketing**
  (Google Ads + Meta Pixel) kategóriát.
- **Böngészés:** hozzájárulásodtól függően az oldalmegtekintések eljutnak a
  Google-hoz és/vagy a Metához (Facebook). Amit az oldalon bárhol beírsz, az nem
  kerül bele.
- **Rendeléskor:** amikor leadod a rendelést, a Google és a Meta értesül róla,
  hogy vásárlás történt, a rendelés végösszegével, pénznemével és tételbontásával
  együtt – kizárólag akkor, ha hozzájárultál a marketing célú követéshez. A Meta
  felé a böngészős Pixel mellett a szerverünk is küld egy deduplikált `Purchase`
  eseményt (Meta Conversions API), amely a Meta böngésző-/kattintás-azonosítókat
  (`_fbp`/`_fbc`), a böngésző `User-Agent` adatát és az e-mail címed egyirányúan
  kivonatolt (SHA-256) formáját tartalmazza.
- **A rendelésed maga** (név, e-mail, telefon, szállítási mód és szállítási cím,
  üzenet, tételek, végösszeg) a saját üzemeltetésű webáruház-rendszerünkben
  (Vendure) tárolódik.
- Nem működtetünk saját analitikai szoftvert; a követést a Google Tag Manager, a
  Meta (Facebook) Pixel és a szerveroldali Meta Conversions API végzi, amelyeket
  a `src/lib/tracking.ts` csak hozzájárulás után engedélyez.

## Ki milyen adatot kap

| Címzett                         | Mit kap                                                                                                                                                                                                                                                                                       | Mikor                                                                                 |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Google (Google Ads / GA4)       | Oldalmegtekintések (`PageView` / `virtualPageview`); rendelés esetén `conversion` esemény a rendelés végösszegével és standard hirdetési azonosítókkal, plusz form begin/submit jelzések                                                                                                      | Minden oldalon (hozzájárulással); leadott rendelés esetén (marketing)                 |
| Meta (Facebook)                 | Oldalmegtekintések (`PageView`), tölcsér-események (`ViewContent`, `AddToCart`, `InitiateCheckout`, `AddPaymentInfo`); rendelés esetén böngészős + szerveroldali `Purchase` esemény tételbontással, pénznemmel, végösszeggel, `_fbp`/`_fbc`, `User-Agent` és SHA-256 kivonatolt e-mail címmel | Minden oldalon / tölcsérlépésnél (marketing hozzájárulással); leadott rendelés esetén |
| Google és Meta (űrlapesemények) | Hogyan épül fel a rendelési űrlap – gombszöveg, mezőfeliratok (pl. `Név *`, `Email cím *`, `Telefonszám`) és beviteli mezőtípusok –, de soha nem az, amit bárki beírt                                                                                                                         | Automatikusan, a rendelési űrlapon (hozzájárulással)                                  |
| Saját rendszerünk (Vendure)     | A teljes rendelés: név, e-mail, telefon, szállítási mód és szállítási cím, üzenet, termékenkénti bontás, végösszeg, valamint egy rendelésazonosító, amely alapján a rendelést össze tudjuk vetni a hozzá tartozó hirdetési konverzióval                                                       | Csak amikor leadod a rendelést                                                        |

## A követés által beállított cookie-k

- A Meta `fbp` cookie-ja – a Facebook számára azonosítja a böngésződet
  (marketing hozzájárulás esetén).
- Google Ads / Analytics cookie-k: `auid`, `gcl_ctr`, valamint a `_ga_*`
  cookie-k (analitikai / marketing hozzájárulás esetén).

Az éles weboldalon ezek valódi, látogatónkénti azonosítók, amelyek segítségével
a Google és a Meta a látogatásodat más weboldalakon gyűjtött adataiddal is össze
tudja kapcsolni. (Egy fejlesztő helyi tesztmásolatán ezek nem valós értékek.)

## Adatvédelem dióhéjban

- A személyes adataid (név, e-mail, telefon, szállítási cím) kizárólag a saját
  rendelési rendszerünkbe kerülnek, ahol tároljuk őket – soha nem a Google-hoz
  vagy a Metához.
- A követési események soha nem tartalmazzák, amit az űrlapokba beírtál –
  legfeljebb az űrlap felépítését: gombszöveg, mezőfeliratok és beviteli
  mezőtípusok.
- A rendeléshez kapcsolódó követés csak akkor fut le, ha a rendelési űrlap
  érvényes adatokkal kerül elküldésre és megadtad a marketing hozzájárulást; a
  normál böngészés az oldalmegtekintésen kívül semmit nem küld.
- Az általunk küldött eseményeken kívül a Google és a Meta a saját eszközeivel,
  a saját feltételei szerint is gyűjt adatokat; rájuk a saját adatvédelmi
  szabályzatuk vonatkozik.
- A weboldal hozzájárulási bannerrel kér engedélyt bármely követőkód betöltése
  előtt. A választásod a böngésződben tárolódik (`localStorage`,
  `dataProtectionConsent` kulcs alatt), és az adatvédelmi oldalon
  (`/adatvedelem`) bármikor módosítható vagy visszavonható.

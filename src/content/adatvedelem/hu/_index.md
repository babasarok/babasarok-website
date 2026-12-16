---
title: Adatvédelmi tájékoztató
cookieBannerHeading: "Fontos számunkra az adatvédelem"
cookieBannerText: "Az oldal cookie-kkal méri a látogatást és a rendelési konverziókat: Google Analytics / Google Ads (Google) és Facebook Pixel (Meta). A mérések csak a hozzájárulásod esetén indulnak el, és a választásod bármikor módosítható az Adatvédelmi tájékoztatóban."
cookieCategories:
  - key: necessary
    label: "Működéshez szükséges sütik"
    description: "Ezek a sütik és tárhelybejegyzések elengedhetetlenek a weboldal alapvető működéséhez (hozzájárulás mentése, bolt/pénznem választás, aktív kosár-munkamenet) és a bankkártyás csalásmegelőzéshez (Alap Barion Pixel)."
    locked: true
    cookies:
      - name: "dataProtectionConsent"
        domain: "babasarok.net"
        lifetime: "Választás módosításáig"
      - name: "babasarok-storefront"
        domain: "babasarok.net"
        lifetime: "1 év"
      - name: "session"
        domain: "api.babasarok.net"
        lifetime: "Munkamenet végéig"
      - name: "ba_vid, ba_vid.*"
        domain: "barion.com"
        lifetime: "Utolsó frissüléstől számított 1,5 év"
      - name: "ba_sid, ba_sid.*"
        domain: "barion.com"
        lifetime: "30 perc"
  - key: analytics
    label: "Elemzési sütik"
    description: "Segítenek megérteni, hogyan használják a weboldalt, így javíthatjuk a felhasználói élményt. (Google Analytics)"
    locked: false
    cookies:
      - name: "_ga, _ga_*"
        domain: "babasarok.net"
        lifetime: "2 év"
  - key: marketing
    label: "Marketing sütik"
    description: "Személyre szabott hirdetések és tartalmak megjelenítéséhez, valamint a kampányok hatékonyságának méréséhez használják. (Google Ads, Meta)"
    locked: false
    cookies:
      - name: "_gcl_*"
        domain: "babasarok.net"
        lifetime: "2 év"
      - name: "_fbp"
        domain: "babasarok.net"
        lifetime: "30 nap"
      - name: "_fbc, _fr"
        domain: "babasarok.net"
        lifetime: "365 nap"
---

Ez az adatvédelmi tájékoztató (továbbiakban: tájékoztató) elmagyarázza, milyen személyes adatokat kezelünk a babasarok.net használata során, milyen jogalapon, mennyi ideig, és mik a jogaid az EU 2016/679 rendelet (GDPR) szerint.

## 2. Milyen adatokat kezelünk, és miért

### Rendelés, számlázás és árajánlatkérés

A „Pénztár” oldalon leadott rendelés vagy árajánlatkérés során az alábbi adatokat küldöd el nekünk: név, e-mail cím, telefonszám, szállítási cím (ha a kiválasztott szállítási mód megkívánja), számlázási név és cím, opcionálisan cégnév és adószám, esetleges üzenet, valamint a kosár tartalma (a kiválasztott termékek és azok beállításai, az árszámítással együtt).

Az adatkezelés jogalapja a szerződéskötés és a megrendelés teljesítése (GDPR 6. cikk (1) b) pont), a számla kiállítása és megőrzése tekintetében pedig jogi kötelezettség teljesítése (GDPR 6. cikk (1) c) pont, a számviteli és adójogi előírások alapján).

### Online fizetés (Barion)

Ha online bankkártyás vagy Barion-egyenleges fizetést választasz, a fizetés a **Barion Payment Zrt.** rendszerén keresztül történik, amely önálló adatkezelőként jár el. A tranzakció lebonyolításához és az erős ügyfél-hitelesítéshez (3D Secure) szükséges adatokat (név, e-mail cím, telefonszám, számlázási és szállítási cím, a rendelés tételei és végösszege) átadjuk a Barion részére (jogalap: szerződés teljesítése, GDPR 6. cikk (1) b) pont). A bankkártya- és egyéb fizetési adatok hozzánk nem jutnak el, azokat kizárólag a Barion kezeli saját [adatkezelési tájékoztatója](https://www.barion.com/hu/adatvedelmi-tajekoztato) szerint.

### Csalásmegelőzés (Alap Barion Pixel)

A weboldalon a bankkártyás visszaélések kiszűrése érdekében az **Alap (Base) Barion Pixel** működik. A csalásmegelőzési célú adatkezelés során a **Barion Payment Zrt.** önálló adatkezelőként jár el; az adatkezelés jogalapja a Barion csalásmegelőzéshez fűződő jogos érdeke (GDPR 6. cikk (1) f) pont), ezért nem igényel marketing hozzájárulást, és az így gyűjtött adatokat a Barion nem használja marketingcélra. A Barion a böngésző digitális ujjlenyomatát és munkamenet-adatait használja a csaló munkamenetek kiszűrésére ezen a weboldalon és más, Barion Smart Gateway-t használó kereskedők oldalain. Részletek a [Barion Adatkezelési tájékoztató](https://www.barion.com/hu/adatvedelmi-tajekoztato) 5.4. fejezetében találhatók.

### Oldallátogatás és kapcsolat

A kapcsolat-oldal csupán elérhetőségeinket mutatja, az oldal látogatása önmagában kapcsolatfelvételi személyes adatot nem gyűjt. A folyamatban lévő rendelésed tartalma és a nyelvi beállításod a böngésződ helyi tárhelyén (local storage / session storage) marad, és a rendelés adatai csak a pénztár használatakor kerülnek a szerverünkre.

### Mérőeszközök (csak a hozzájárulásoddal)

Az oldal a látogatást és a rendelési konverziókat méri. Ha kifejezetten hozzájárulsz, az alábbi eszközök töltődnek be:

- **Google Analytics / Google Ads** (Google LLC) — Google Tag Manager segítségével látogatást és rendelési konverziót mér.
- **Meta-pixel és Meta Conversions API** (Meta Platforms Inc.) — az oldal látogatását és a rendelési konverziókat méri. Marketing-hozzájárulás esetén a rendelés leadásakor a böngésző Meta-azonosítói (`_fbp`, illetve ha rendelkezésre áll, `_fbc`), a böngésző típusa (`User-Agent`), valamint az e-mail címed egyirányúan kivonatolt (SHA-256) formája szerveroldalon is továbbításra kerül a Meta felé a vásárlási konverzió pontos hozzárendelése érdekében; a böngésző-azonosítók és a `User-Agent` a rendelés rekordjával együtt tárolódnak.

A mérés jogalapja a hozzájárulásod. Ezek az eszközök cookie-t tárolnak az eszközödön, és a látogató IP-címét, készülékadatait a szolgáltatóknak továbbítják. Mindkét szolgáltató amerikai cég, ezért az adatok nemzetközi átvitelét az Európai Bizottság standard szerződési rendelkezései (SCC) és a szolgáltatókkal kötött adatvédelmi kiegészítő megállapodás (DPA) alapján végezzük. Ha nem adod meg a hozzájárulást, a mérőeszközök nem töltődnek be.

A hozzájárulásodat a lenti „Hozzájárulás módosítása” gombbal bármikor módosíthatod vagy visszavonhatod; a visszavonás azonnal hatályos (a mérések már nem indulnak el), és a visszavonás előtti, hozzájáruláshoz kötött feldolgozás érvényességét nem érinti.

## 3. Cookie-k és böngészőtárhely

### Működéshez elengedhetetlen cookie-k és tárhelybejegyzések

Ezek a weboldal működéséhez és a fizetési csalásmegelőzéshez szükségesek, ezért hozzájárulás nélkül is aktívak:

- **`babasarok-storefront`** (`babasarok.net`, 1 év): a manuálisan kiválasztott bolt/pénznem (HU/EUR) megjegyzése.
- **`session`** (`api.babasarok.net`, munkamenet végéig): az aktív pénztár- és rendelési munkamenet azonosítása a webáruház-szerverrel.
- **`dataProtectionConsent`** (helyi tárhely / local storage, a választás módosításáig): a süti-hozzájárulási döntésed tárolása.
- **`ba_vid` és `ba_vid.*`** (Barion Payment Zrt., az utolsó frissüléstől számított 1,5 év): a Barion Smart Gateway során a bankkártyás csalások kiszűrése az eszköz digitális ujjlenyomata és böngészési szokások alapján (több munkameneten átívelő azonosítás). Minden látogatás 1,5 évvel meghosszabbítja a lejáratot; az adatkezelés a Barion jogos érdeke csalásmegelőzés céljából.
- **`ba_sid` és `ba_sid.*`** (Barion Payment Zrt., 30 perc): a munkamenet azonosítása az adott honlapon belül és honlapokon átívelően a bankkártyás csalások kiszűrése érdekében.

### Mérőeszközök cookie-jai (csak a hozzájárulásoddal)

Ha a mérőeszközökhöz hozzájárulsz, az alábbi cookie-k kerülhetnek az eszközödre:

- **Google cookie-k** (`_ga`, `_ga_*`, `_gcl_*`): a Google állítja be, legfeljebb 2 évre; analitikai és hirdetésmérési cél.
- **Meta cookie-k** (`_fbp`: 30 nap; `_fbc`, `_fr`: legfeljebb 365 nap): a Meta állítja be, hirdetési mérési cél.

## 4. Hová kerülnek az adataid (adatfeldolgozók és önálló adatkezelők)

- **Saját webáruház-rendszerünk (Vendure) — Hetzner Online GmbH** (Németország, adatfeldolgozó) — a rendeléseket és árajánlatkéréseket saját üzemeltetésű szerverünkön tároljuk.
- **Cloudflare, Inc.** (adatfeldolgozó) — az oldal hostolása és forgalmazása (CDN), hibajelentések naplózása, a rendelés-visszaigazoló e-mailek kiküldése (Cloudflare Email Sending), valamint az e-mail-továbbítás (Email Routing), amely a beérkező ügyfélleveleket az üzemeltető Gmail-fiókjába (**Google LLC**) továbbítja.
- **Barion Payment Zrt.** (1117 Budapest, Irinyi József utca 4–20., cégjegyzékszám: 01-10-048552, MNB engedély száma: H-EN-I-1064/2013, [adatkezelési tájékoztató](https://www.barion.com/hu/adatvedelmi-tajekoztato)) — **önálló adatkezelő** az online fizetések lebonyolítása és az Alap Barion Pixel csalásmegelőzési adatkezelése során.
- **KBOSS.hu Kft. (Számlázz.hu)** (1031 Budapest, Záhony utca 7., cégjegyzékszám: 01-09-303201, adószám: 13421739-2-41) — **adatfeldolgozó** az elektronikus számlák és díjbekérők kiállításához, valamint a jogszabály által előírt **NAV Online Számla** adatszolgáltatáshoz.
- **GLS General Logistics Systems Hungary Kft.** (2351 Alsónémedi, GLS Európa utca 2., adatvédelmi elérhetőség: `adatvedelem@gls-hungary.com`) — **önálló adatkezelő** (postai szolgáltató) a csomagok kiszállításához (név, szállítási cím, e-mail cím, telefonszám, utánvét esetén a beszedendő összeg).
- **Google LLC** és **Meta Platforms Inc.** — hozzájáruláshoz kötött mérőeszközök, részletek a 2. pontban.

## 5. Mennyi ideig tároljuk

- **Rendelés és számlázási adatok:** ha a rendelés teljesül, 8 évig őrizzük (kötelező számviteli és adójogi megőrzési idő), ezután töröljük; ha az árajánlat nem vezetett rendeléshez, 12 hónap elteltével töröljük. A marketing-hozzájárulás esetén a rendeléshez rögzített Meta-azonosítók (`_fbp`, `_fbc`) és böngésző-azonosító (`User-Agent`) a rendelés megőrzési idejéig maradnak meg.
- **Hozzájárulás:** a böngésződben tárolva, a választás módosításakor azonnal frissül/törlődik.
- **Működéshez szükséges és mérőcookie-k:** a 3. pontban feltüntetett időtartamig, illetve a Barion adatkezelési tájékoztatója szerint.
- **Cloudflare kérés- és hibanapló-adatok:** a Cloudflare nyilvános adatmegőrzési politikája szerint, rövid ideig.

## 6. A jogaid

A személyes adataiddal kapcsolatban kérhetsz tájékoztatást, helyesbítést, törlést vagy a kezelés korlátozását; tiltakozhatsz a feldolgozás ellen, és kérheted az adatok hordozhatóságát is. A kérelmekre 1 hónapon belül e-mailben válaszolunk. Amennyiben úgy véled, hogy a személyes adataid kezelése sérti a hatályos jogi előírásokat, panaszt tehetsz a Nemzeti Adatvédelmi és Információszabadság Hatóságnál ([https://www.naih.hu/](https://www.naih.hu/)).

## 7. A tájékoztató módosítása

Az adatkezelő a tájékoztatót a feldolgozás vagy a jogi környezet változásának megfelelően bármikor módosíthatja. A hatályos változat a jelen oldalon publikált tájékoztató.

_Legutóbbi módosítás: 2026. december 9._

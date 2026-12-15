import type { ReactElement } from "react";

interface GuideRow {
  action: string;
  consequence: string;
}

interface GuideSection {
  heading: string;
  actionHeader: string;
  consequenceHeader: string;
  rows: readonly GuideRow[];
}

const GUIDE_SECTIONS: readonly GuideSection[] = [
  {
    heading: "Alapbeállítások",
    actionHeader: "Mit állítasz be",
    consequenceHeader: "Mi történik",
    rows: [
      {
        action: "Engedélyezve: BE / KI",
        consequence:
          "Bekapcsolva azonnal élesedik (ha a dátumok is stimmelnek és nincs kimerülve). Kikapcsolva leáll és eltűnik a webshopról.",
      },
      {
        action: "Kezdés / Befejezés dátuma",
        consequence:
          "Az akció csak ezen az időablakon belül él és látszik az oldalon; lejáratkor magától eltűnik.",
      },
      {
        action: "Kuponkód üresen hagyva",
        consequence:
          "Automatikus akció: megjelenik a webshopon (jelvény, áthúzott ár, kosár-emlékeztető) és automatikusan levonódik.",
      },
      {
        action: "Kuponkód kitöltve",
        consequence:
          "Kuponos akció: sehol nem jelenik meg nyilvánosan, csak a pénztárnál a kód beírásával érvényesül.",
      },
      {
        action: "Felhasználási limit megadva (pl. 1)",
        consequence:
          "Ennyi leadott, nem törölt rendelés után automatikusan leáll, a listán piros Kimerült jelzést kap, automatikus akciónál eltűnik a webshopról. Üresen hagyva korlátlan.",
      },
      {
        action: "Vásárlónkénti limit kitöltve",
        consequence: "Az admin nem engedi menteni (még nincs vásárlói fiók a webshopon).",
      },
    ],
  },
  {
    heading: "Milyen akciót hogyan állíts be",
    actionHeader: "Mit állítasz be (Feltétel + Művelet)",
    consequenceHeader: "Mit lát a vásárló",
    rows: [
      {
        action: "Termékakció: 1 db kiválasztott termék (vagy címke) + % kedvezmény ugyanazokra",
        consequence:
          "Zöld −N% jelvény a kártyán és a termékoldalon, áthúzott eredeti ár, és megjelenik a Csak akciós termékek szűrő.",
      },
      {
        action: "Mennyiségi akció: 2+ db kiválasztott termék + % kedvezmény ugyanazokra",
        consequence:
          "Nincs jelvény a kártyán; a termékoldalon zöld ajánlat-doboz látszik, a kosárban pedig szól, hány db hiányzik még.",
      },
      {
        action:
          "Összeghatáros akció: Minimum rendelési összeg + Ingyenes szállítás vagy Rendelési % / fix Ft kedvezmény",
        consequence:
          "A kosárban és a pénztárnál élőben mutatja, mennyi Ft hiányzik még a kedvezményhez, majd eléréskor automatikusan levonja.",
      },
      {
        action:
          "Átmeneti ingyenes szállítás mindenkinek (pl. 0 Ft minimum összeggel, meglévő 25 000 Ft-os akció mellett)",
        consequence:
          "Több aktív ingyenes szállítási akció közül mindig csak a legalacsonyabb küszöbű látszik; ha egy kedvezőbb (vagy 0 Ft-os) már teljesül, vagy a vásárló személyes átvételt választ, a magasabb küszöbű emlékeztető nem jelenik meg.",
      },
      {
        action: "Vegyél X-et, Y ingyen: feltétel és művelet párban",
        consequence:
          "Mindkét termék oldalán névvel jelzi az akciót; ha X a kosárban van, emlékezteti a vásárlót az ajándék Y termék hozzáadására.",
      },
      {
        action:
          "Párosított akció: 1 db A termék + % kedvezmény B termékre (vagy rendelési kedvezmény)",
        consequence:
          "Mindkét termék oldalán névvel jelzi az ajánlatot; ha A a kosárban van, a kosárban is felhívja a figyelmet B-re.",
      },
      {
        action: "Hiányzó művelet / hibás kombináció",
        consequence:
          "Mentéskor az admin magyar hibaüzenettel megállít és megmondja, mit kell javítani.",
      },
    ],
  },
  {
    heading: "Felhasználás követése",
    actionHeader: "Mit nézel / csinálsz",
    consequenceHeader: "Mi történik",
    rows: [
      {
        action: "Promóciók listája → Felhasználás oszlop",
        consequence:
          "Egyből látod a felhasznált / limit arányt (kimerült akciónál piros Kimerült jelzéssel, korlátlannál csak a darabszámmal).",
      },
      {
        action: "Promóció adatlapja → Felhasználás doboz",
        consequence:
          "Mutatja, hány felhasználás történt és mennyi maradt még, alatta pedig listázza az összes leadott rendelést kattintható linkkel, dátummal, vásárlóval, állapottal és összeggel.",
      },
      {
        action: "Vásárló még csak a kosarába tette a kupont",
        consequence: "Nem számít bele a felhasználásba, amíg le nem adja a rendelést.",
      },
      {
        action: "Rendelés törlése (Törölve állapot)",
        consequence:
          "A rendelés megmarad a promóció listájában (nem számít a limitbe) jelzéssel, és 1 alkalom visszaszabadul a limitből.",
      },
    ],
  },
];

export function PromotionGuideBlock(): ReactElement {
  return (
    <details className="group text-sm">
      <summary className="cursor-pointer font-medium select-none">
        Promóciók útmutató — Mit állítasz be → Mi történik
      </summary>

      <div className="mt-4 space-y-5">
        {GUIDE_SECTIONS.map((section) => (
          <section key={section.heading} className="space-y-2">
            <h4 className="font-medium">{section.heading}</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-muted-foreground border-b text-left text-xs">
                    <th className="w-2/5 py-1.5 pr-4 font-medium">{section.actionHeader}</th>
                    <th className="py-1.5 font-medium">{section.consequenceHeader}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {section.rows.map((row) => (
                    <tr key={row.action}>
                      <td className="py-2 pr-4 align-top font-medium">{row.action}</td>
                      <td className="text-muted-foreground py-2 align-top">{row.consequence}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </div>
    </details>
  );
}

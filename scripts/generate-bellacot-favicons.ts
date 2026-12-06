/**
 * One-off generator for the BellaCot favicon set, derived from the brand's
 * vector logo (`src/assets/images/site-navigation/bellacot-logo.svg`).
 *
 * The favicon crops the mother-and-baby mark only (viewBox below), excluding
 * the wordmark and tagline, which are illegible at favicon sizes. Outputs land
 * in `src/assets/favicons/bellacot/` and are committed — rerun only when the
 * source SVG changes:
 *
 *   pnpm exec tsx scripts/generate-bellacot-favicons.ts
 */
import { mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import pngToIco from "png-to-ico";
import sharp from "sharp";

const SOURCE = "src/assets/images/site-navigation/bellacot-logo.svg";
const OUT_DIR = "src/assets/favicons/bellacot";

/** The mark's bounding box in the 1254×1254 source, squared with padding,
 * ending above the wordmark (its first ink row is 857). */
const MARK_VIEWBOX = { x: 223, y: 64, size: 792 };

const PNG_SIZES = [16, 32, 180, 192, 512] as const;

const FILE_NAMES: Record<(typeof PNG_SIZES)[number], string> = {
  16: "favicon-16x16.png",
  32: "favicon-32x32.png",
  180: "apple-touch-icon.png",
  192: "android-chrome-192x192.png",
  512: "android-chrome-512x512.png",
};

async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });

  const pngs: { size: number; buffer: Buffer }[] = [];
  for (const size of PNG_SIZES) {
    const buffer = await sharp(SOURCE)
      .extract({
        left: MARK_VIEWBOX.x,
        top: MARK_VIEWBOX.y,
        width: MARK_VIEWBOX.size,
        height: MARK_VIEWBOX.size,
      })
      .resize(size, size)
      .png()
      .toBuffer();
    pngs.push({ size, buffer });
    await sharp(buffer).toFile(path.join(OUT_DIR, FILE_NAMES[size]));
  }

  const ico = await pngToIco(
    pngs.filter((p) => p.size === 16 || p.size === 32).map((p) => p.buffer)
  );
  await writeFile(path.join(OUT_DIR, "favicon.ico"), ico);

  // Safari pinned tab: the mark's own vector path, black, cropped to the mark.
  const source = await readFile(SOURCE, "utf8");
  const markPath = / d="([^"]+)"/.exec(source)?.[1];
  if (!markPath) {
    throw new Error(`no path found in ${SOURCE}`);
  }
  const view = `${MARK_VIEWBOX.x} ${MARK_VIEWBOX.y} ${MARK_VIEWBOX.size} ${MARK_VIEWBOX.size}`;
  await writeFile(
    path.join(OUT_DIR, "safari-pinned-tab.svg"),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}"><path fill="#000" fill-rule="evenodd" d="${markPath}"/></svg>`
  );
}

main();

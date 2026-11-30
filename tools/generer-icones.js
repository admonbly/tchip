/* Génère toutes les icônes et écrans de lancement à partir de Momo (momo.js, le même dessin que dans le jeu).
 * Usage : npm run icones   (après « npx cap add android/ios », ou quand Momo change)
 * - web     : assets/app-icon.svg (Momo en entier), assets/favicon.svg et favicon-32.png (son visage, pour l'onglet),
 *             favicon-180.png, app-icon-192.png, -512.png, -maskable-512.png, logo-mark.svg
 * - Android : icône adaptative (la monochrome d'Android 13 reste la silhouette de la bulle), anciennes icônes, splash
 * - iOS     : icône 1024 sans transparence (exigence App Store), splash clair et sombre
 */
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const MOMO = require("../momo.js");

const racine = path.resolve(__dirname, "..");
const R = (...p) => path.join(racine, ...p);
const C = { piment: "#FF4D2E", papier: "#FFF3DF", encre: "#1D1B4F", indigo: "#1D1B4F", nuit: "#14122E", mangue: "#FFC233" };

// Momo dans son repère 120×120, en tenue Tchip : bras levés pour l'icône (l'attitude), au calme pour le lancement.
// « visage » : gros plan sur la tête, lisible même en 16 px dans un onglet.
const CADRES = {
  icone: { humeur: "joie", cx: 60, cy: 53, largeur: 110 },
  lancement: { humeur: "neutre", cx: 60, cy: 55, largeur: 104 },
  nuit: { humeur: "neutre", cx: 60, cy: 55, largeur: 104 },
  visage: { humeur: "neutre", cx: 60, cy: 50, largeur: 70 }
};
function mascotte(v) { return MOMO.dessin(CADRES[v].humeur, MOMO.tenue(null), v); }
// part = largeur utile de Momo / plus petit côté
function svgTexte(l, h, { fond, part, variante, rayon }) {
  const k = CADRES[variante], s = (Math.min(l, h) * part) / k.largeur;
  const tx = l / 2 - k.cx * s, ty = h / 2 - k.cy * s;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + l + '" height="' + h + '" viewBox="0 0 ' + l + " " + h + '">' +
    (fond ? '<rect width="' + l + '" height="' + h + '"' + (rayon ? ' rx="' + rayon + '"' : "") + ' fill="' + fond + '"/>' : "") +
    '<g transform="translate(' + tx + " " + ty + ") scale(" + s + ')">' + mascotte(variante) + "</g></svg>";
}
function svg(l, h, options) { return Buffer.from(svgTexte(l, h, options)); }
// Bannière Google Play (1024×500) : logo, mascotte sur pastille piment, frise wax (comme l'écran de résultat).
function banniere() {
  const logo = fs.readFileSync(R("assets/logo-wordmark.svg"), "utf8").replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  const couleurs = [C.piment, C.mangue, "#19B38A", C.indigo];
  let frise = "";
  for (let i = 0; i < 26; i++) {
    const x = i * 40;
    frise += i % 2 === 0
      ? '<path d="M' + x + ' 44a20 20 0 0 1 40 0z" fill="' + couleurs[i % 4] + '"/>'
      : '<circle cx="' + (x + 20) + '" cy="16" r="12" fill="' + couleurs[i % 4] + '"/>';
  }
  const s = 220 / CADRES.icone.largeur;
  return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="500" viewBox="0 0 1024 500">' +
    '<rect width="1024" height="500" fill="' + C.papier + '"/>' +
    '<g transform="translate(70 115) scale(2.4) translate(8 0)">' + logo + "</g>" +
    '<circle cx="830" cy="225" r="140" fill="' + C.piment + '"/>' +
    '<g transform="translate(' + (830 - CADRES.icone.cx * s) + " " + (225 - CADRES.icone.cy * s) + ") scale(" + s + ')">' + mascotte("icone") + "</g>" +
    '<g transform="translate(0 456)">' + frise + "</g></svg>");
}
// L'icône de l'app : Momo en entier, bras levés, sur fond piment. Écrite aussi en SVG (manifeste, source des PNG).
const ICONE_SVG = svgTexte(1024, 1024, { fond: C.piment, part: 0.8, variante: "icone" });
const icone = sharp(Buffer.from(ICONE_SVG), { density: 300 }).resize(1024, 1024).flatten({ background: C.piment }).png();
// L'onglet du navigateur : le visage de Momo, en gros plan, sur une pastille piment aux coins arrondis.
const FAVICON_SVG = svgTexte(64, 64, { fond: C.piment, part: 0.98, variante: "visage", rayon: 14 });
async function iconePng(taille, masque) {
  let img = sharp(await icone.clone().toBuffer()).resize(taille, taille);
  if (masque) {
    const forme = masque === "rond"
      ? '<circle cx="' + taille / 2 + '" cy="' + taille / 2 + '" r="' + taille / 2 + '"/>'
      : '<rect width="' + taille + '" height="' + taille + '" rx="' + taille * 0.18 + '"/>';
    img = sharp(await img.png().toBuffer()).composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="' + taille + '" height="' + taille + '">' + forme + "</svg>"), blend: "dest-in" }]);
  }
  return img.png();
}
async function ecrire(dest, sortie) { fs.mkdirSync(path.dirname(dest), { recursive: true }); await sortie.toFile(dest); console.log("  ", path.relative(racine, dest)); }
function existe(p) { return fs.existsSync(R(p)); }

(async function () {
  console.log("Web");
  for (const [f, contenu] of [["assets/app-icon.svg", ICONE_SVG], ["assets/favicon.svg", FAVICON_SVG],
    ["assets/logo-mark.svg", svgTexte(120, 120, { part: 0.92, variante: "lancement" }).replace("<svg ", '<svg role="img" aria-label="Momo" ')]]) {
    fs.writeFileSync(R(f), contenu + "\n"); console.log("  ", f);
  }
  await ecrire(R("assets/favicon-32.png"), sharp(Buffer.from(FAVICON_SVG), { density: 300 }).resize(32, 32).png());
  await ecrire(R("assets/favicon-180.png"), await iconePng(180));
  await ecrire(R("assets/app-icon-192.png"), await iconePng(192));
  await ecrire(R("assets/app-icon-512.png"), await iconePng(512));
  await ecrire(R("assets/app-icon-maskable-512.png"), sharp(svg(512, 512, { fond: C.piment, part: 0.56, variante: "icone" })).png());

  if (existe("android")) {
    console.log("Android");
    const res = "android/app/src/main/res";
    const densites = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
    for (const [d, k] of Object.entries(densites)) {
      await ecrire(R(res, "mipmap-" + d, "ic_launcher.png"), await iconePng(48 * k, "carre"));
      await ecrire(R(res, "mipmap-" + d, "ic_launcher_round.png"), await iconePng(48 * k, "rond"));
      // couche avant de l'icône adaptative : la mascotte tient dans la zone sûre (66 dp sur 108)
      await ecrire(R(res, "mipmap-" + d, "ic_launcher_foreground.png"), sharp(svg(108 * k, 108 * k, { part: 0.5, variante: "icone" })).png());
      // splash des Android < 12 (les plus récents utilisent le thème de lancement, voir styles.xml)
      const [pl, ph] = [320 * k, 480 * k].map(Math.round);
      await ecrire(R(res, "drawable-port-" + d, "splash.png"), sharp(svg(pl, ph, { fond: C.papier, part: 0.38, variante: "lancement" })).png());
      await ecrire(R(res, "drawable-land-" + d, "splash.png"), sharp(svg(ph, pl, { fond: C.papier, part: 0.38, variante: "lancement" })).png());
    }
    await ecrire(R(res, "drawable", "splash.png"), sharp(svg(480, 320, { fond: C.papier, part: 0.38, variante: "lancement" })).png());
    await ecrire(R("assets/store/google-play-icone-512.png"), await iconePng(512));
    await ecrire(R("assets/store/google-play-banniere-1024x500.png"), sharp(banniere()).flatten({ background: C.papier }).png());
  }

  if (existe("ios")) {
    console.log("iOS");
    const xc = "ios/App/App/Assets.xcassets";
    // l'App Store refuse une icône avec canal alpha : flatten + removeAlpha
    await ecrire(R(xc, "AppIcon.appiconset", "AppIcon-512@2x.png"), sharp(await icone.clone().toBuffer()).removeAlpha().png());
    for (const [nom, fond, variante] of [["splash-2732x2732", C.papier, "lancement"], ["splash-nuit-2732x2732", C.nuit, "nuit"]]) {
      await ecrire(R(xc, "Splash.imageset", nom + ".png"), sharp(svg(2732, 2732, { fond, part: 0.2, variante })).png({ compressionLevel: 9 }));
    }
    for (const ancien of ["splash-2732x2732-1.png", "splash-2732x2732-2.png"]) fs.rmSync(R(xc, "Splash.imageset", ancien), { force: true });
    fs.writeFileSync(R(xc, "Splash.imageset", "Contents.json"), JSON.stringify({
      images: [
        { idiom: "universal", filename: "splash-2732x2732.png" },
        { idiom: "universal", filename: "splash-nuit-2732x2732.png", appearances: [{ appearance: "luminosity", value: "dark" }] }
      ],
      info: { version: 1, author: "xcode" }
    }, null, 2) + "\n");
  }
  console.log("✓ Icônes générées");
})().catch(function (e) { console.error(e); process.exit(1); });

/* Tchip — le dessin de Momo, la mascotte (SVG, repère 120 × 120).
 * Partagé entre l'app (navigateur, window.TCHIP_MOMO) et le générateur d'icônes (Node, require) :
 * le même Momo partout, dans le jeu, l'onglet du navigateur, l'icône de l'app et les stores.
 *
 * Un petit personnage en forme de bulle de parole (le « tchip » du logo) : grands yeux, sourcils, bouche,
 * bras, pieds, et une tenue aux couleurs d'un pays.
 * dessin(humeur, tenue, n) renvoie le contenu du SVG (sans la balise <svg>) ;
 * humeur : joie | neutre | triste | dodo ; tenue : tenue(code, region) ; n : rend uniques les découpes.
 */
(function (racine) {
  "use strict";

  var COULEURS = { encre: "#1D1B4F", corps: "#4B47B8", ombre: "#2E2B80", oeil: "#FFFDF7", joue: "#FF7A5C", larme: "#8FD3FF", mangue: "#FFC233" };

  // Foulard aux couleurs du drapeau. Motif : pois « wax » en Afrique de l'Ouest et centrale, « madras » aux Antilles,
  // rayures ailleurs. Quelques pays ont aussi un couvre-chef connu chez eux.
  // À FAIRE VALIDER par des gens du pays, comme le reste du contenu (l'authenticité avant tout, jamais de caricature).
  var TENUES = {
    CI: { c: ["#F77F00", "#FFFFFF", "#009E60"] }, CM: { c: ["#007A5E", "#CE1126", "#FCD116"] },
    SN: { c: ["#00853F", "#FDEF42", "#E31B23"] }, CD: { c: ["#007FFF", "#F7D618", "#CE1021"] },
    BE: { c: ["#2D2926", "#FDDA24", "#EF3340"] }, CH: { c: ["#DA291C", "#FFFFFF", "#DA291C"] },
    FR: { c: ["#0055A4", "#FFFFFF", "#EF4135"], chapeau: "beret" }, QC: { c: ["#003DA5", "#FFFFFF", "#003DA5"], chapeau: "tuque" },
    DZ: { c: ["#006233", "#FFFFFF", "#D21034"] }, RE: { c: ["#0055A4", "#FFD23F", "#CE1126"] },
    BF: { c: ["#EF2B2D", "#FCD116", "#009E49"] }, HT: { c: ["#00209F", "#D21034"] },
    CG: { c: ["#009543", "#FBDE4A", "#DC241F"] }, BJ: { c: ["#008751", "#FCD116", "#E8112D"] },
    GP: { c: ["#F2B705", "#E4572E", "#2E8B57"], motif: "madras" }, MQ: { c: ["#E4572E", "#F2B705", "#2E8B57"], motif: "madras" },
    TG: { c: ["#006A4E", "#FFCE00", "#D21034"] }, ML: { c: ["#14B53A", "#FCD116", "#CE1126"] },
    TD: { c: ["#002664", "#FECB00", "#C60C30"] }, MA: { c: ["#C1272D", "#006233"], chapeau: "fez" },
    TN: { c: ["#E70013", "#FFFFFF"], chapeau: "chechia" }, MG: { c: ["#FFFFFF", "#FC3D32", "#007E3A"] },
    GA: { c: ["#009E60", "#FCD116", "#3A75C4"] }
  };
  var TENUE_TCHIP = { c: ["#FF4D2E", "#FFC233", "#19B38A"], motif: "wax" };
  // Abonné Tchip+ : sa tenue de tous les jours devient dorée, avec une couronne.
  var TENUE_PLUS = { c: ["#FFD54A", "#F5B700", "#FFD54A"], motif: "wax", chapeau: "couronne" };
  // region : celle de TCHIP_PAYS (en français), pour choisir le motif du foulard ; plus : Tchip+ actif.
  function tenue(code, region, plus) {
    if (!code || !Object.prototype.hasOwnProperty.call(TENUES, code)) return plus ? TENUE_PLUS : TENUE_TCHIP; // pays arrivé en ligne : tenue Tchip
    var x = TENUES[code];
    return { c: x.c, chapeau: x.chapeau, motif: x.motif || (/^Afrique (de l'Ouest|centrale)/.test(region || "") ? "wax" : "rayures") };
  }

  var CORPS = "M60 15C84 15 100 31 100 52C100 73 84 89 60 89C54 89 48.5 88 43.5 86.2L19 97L28 79.5C22.5 72.5 20 63 20 52C20 31 36 15 60 15Z";
  var FOULARD = "M24 69Q60 84 96 69L93 79Q60 94 27 79Z";
  // Bras de chaque pose : [tracé, main x, main y], à gauche puis à droite.
  var POSES = {
    neutre: [["M27 60Q17 64 13 74", 13, 74], ["M93 60Q103 64 107 74", 107, 74]],
    joie: [["M27 50Q15 44 11 30", 11, 30], ["M93 50Q105 44 109 30", 109, 30]],
    triste: [["M27 64Q20 70 16 79", 16, 79], ["M93 64Q100 71 101 81", 101, 81]],
    dodo: [["M31 69Q38 75 47 73", 47, 73], ["M89 69Q82 75 73 73", 73, 73]]
  };
  var E = COULEURS.encre;

  function trait(d, couleur, epaisseur, classe) {
    return '<path' + (classe ? ' class="' + classe + '"' : '') + ' d="' + d + '" fill="none" stroke="' + couleur + '" stroke-width="' + epaisseur + '" stroke-linecap="round" stroke-linejoin="round"/>';
  }
  function bras(b) {
    return trait(b[0], E, 12) + trait(b[0], COULEURS.corps, 6.5) +
      '<circle cx="' + b[1] + '" cy="' + b[2] + '" r="5.6" fill="' + COULEURS.corps + '" stroke="' + E + '" stroke-width="2.6"/>';
  }
  function etoile(x, y, r) {
    return '<path d="M' + x + ' ' + (y - r) + 'Q' + x + ' ' + y + ' ' + (x + r) + ' ' + y + 'Q' + x + ' ' + y + ' ' + x + ' ' + (y + r) +
      'Q' + x + ' ' + y + ' ' + (x - r) + ' ' + y + 'Q' + x + ' ' + y + ' ' + x + ' ' + (y - r) + 'Z" fill="' + COULEURS.mangue + '" stroke="' + E + '" stroke-width="1.6" stroke-linejoin="round"/>';
  }
  // Deux yeux : blanc, pupille (décalée selon le regard) et un reflet.
  function yeux(ry, px, py, rp) {
    var h = "";
    [46, 74].forEach(function (cx) {
      h += '<ellipse cx="' + cx + '" cy="45" rx="8.5" ry="' + ry + '" fill="' + COULEURS.oeil + '" stroke="' + E + '" stroke-width="2.6"/>' +
        '<circle cx="' + (cx + px) + '" cy="' + (45 + py) + '" r="' + rp + '" fill="' + E + '"/>' +
        '<circle cx="' + (cx + px + 2) + '" cy="' + (45 + py - 2.5) + '" r="1.7" fill="#FFFFFF"/>';
    });
    return '<g class="yeux">' + h + '</g>';
  }
  function visage(humeur) {
    var joues = '<ellipse cx="34" cy="58" rx="5.5" ry="3.2" fill="' + COULEURS.joue + '" opacity=".65"/><ellipse cx="86" cy="58" rx="5.5" ry="3.2" fill="' + COULEURS.joue + '" opacity=".65"/>';
    if (humeur === "joie") {
      return trait("M37 28Q45 22 53 27M67 27Q75 22 83 28", E, 3.2) + yeux(10, 1.5, -1.5, 5.2) + joues +
        '<path d="M48 58Q60 59 72 58Q71 74 60 74Q49 74 48 58Z" fill="' + E + '"/>' +
        '<path d="M53 69Q60 64 67 69Q64 73.5 60 73.5Q56 73.5 53 69Z" fill="#FF4D2E"/>';
    }
    if (humeur === "triste") {
      return trait("M38 33Q45 31 51 27M69 27Q75 31 82 33", E, 3.2) + yeux(9.5, 0.5, 4, 4.4) +
        trait("M51 66Q60 59 69 66", E, 3.2) +
        '<path d="M80 55Q84 61 80 64Q76 61 80 55Z" fill="' + COULEURS.larme + '" stroke="' + E + '" stroke-width="1.4"/>';
    }
    if (humeur === "dodo") {
      return trait("M39 35Q46 33 52 35M68 35Q74 33 81 35", E, 2.6) + trait("M38 46Q46 52 54 46M66 46Q74 52 82 46", E, 3.4) + joues +
        '<ellipse cx="60" cy="62" rx="3.5" ry="4" fill="' + E + '"/>';
    }
    return trait("M38 31Q45 27 52 30M68 30Q75 27 82 31", E, 3.2) + yeux(10, 1.5, 2, 4.6) + joues + trait("M52 60Q60 67 68 60", E, 3.2);
  }
  // Le foulard : bandes aux couleurs du drapeau, motif par-dessus, nœud et deux pans sur le côté.
  function foulard(tn, id) {
    var c = tn.c, l = 72 / c.length, h = "";
    c.forEach(function (couleur, i) { h += '<rect x="' + (24 + i * l) + '" y="60" width="' + (l + 0.5) + '" height="40" fill="' + couleur + '"/>'; });
    if (tn.motif === "wax") {
      for (var y = 72, r = 0; y < 92; y += 5.5, r++) {
        for (var x = 27 + (r % 2) * 3.5; x < 95; x += 7) h += '<circle cx="' + x + '" cy="' + y + '" r="1.5" fill="' + E + '" opacity=".3"/>';
      }
    } else if (tn.motif === "madras") {
      h += '<rect x="20" y="74" width="80" height="3" fill="' + c[1] + '" opacity=".55"/><rect x="20" y="81" width="80" height="2" fill="' + c[2] + '" opacity=".55"/>';
      for (var v = 28; v < 96; v += 8) h += '<rect x="' + v + '" y="60" width=".9" height="40" fill="' + E + '" opacity=".35"/>';
      h += '<rect x="20" y="78" width="80" height=".9" fill="' + E + '" opacity=".35"/>';
    }
    var pan = c[c.length - 1];
    return '<clipPath id="' + id + '"><path d="' + FOULARD + '"/></clipPath><g clip-path="url(#' + id + ')">' + h + '</g>' +
      '<path d="' + FOULARD + '" fill="none" stroke="' + E + '" stroke-width="2.6" stroke-linejoin="round"/>' +
      '<path d="M85 82L80 97L87 95Z" fill="' + pan + '" stroke="' + E + '" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M90 83L97 96L91 97Z" fill="' + pan + '" stroke="' + E + '" stroke-width="2" stroke-linejoin="round"/>' +
      '<circle cx="88" cy="79" r="5" fill="' + c[0] + '" stroke="' + E + '" stroke-width="2.2"/>';
  }
  function chapeau(tn) {
    if (tn.chapeau === "couronne") {
      return '<path d="M43 21L45 6L53 13L60 2L67 13L75 6L77 21Q60 25 43 21Z" fill="#FFC233" stroke="' + E + '" stroke-width="2.4" stroke-linejoin="round"/>' +
        '<circle cx="60" cy="16" r="2.6" fill="#FF4D2E" stroke="' + E + '" stroke-width="1.4"/>' +
        '<circle cx="50" cy="17" r="1.8" fill="#19B38A"/><circle cx="70" cy="17" r="1.8" fill="#19B38A"/>';
    }
    if (tn.chapeau === "beret") return '<path d="M38 22Q40 10 60 10Q82 10 86 20Q74 26 58 25Q44 25 38 22Z" fill="' + E + '"/>' + trait("M60 10L61 5", E, 3);
    if (tn.chapeau === "tuque") {
      return '<path d="M35 18Q36 2 60 2Q84 2 85 18Z" fill="' + tn.c[0] + '" stroke="' + E + '" stroke-width="2.6" stroke-linejoin="round"/>' +
        '<rect x="33" y="14" width="54" height="8" rx="4" fill="#FFFFFF" stroke="' + E + '" stroke-width="2.4"/>' +
        '<circle cx="60" cy="5" r="4.5" fill="#FFFFFF" stroke="' + E + '" stroke-width="2.2"/>';
    }
    if (tn.chapeau === "fez") {
      return '<path d="M47 19L50 4Q60 1 70 4L73 19Q60 22 47 19Z" fill="#C1272D" stroke="' + E + '" stroke-width="2.4" stroke-linejoin="round"/>' +
        trait("M60 3Q68 5 70 14", E, 2.2) + '<circle cx="70" cy="15" r="2.3" fill="' + E + '"/>';
    }
    if (tn.chapeau === "chechia") {
      return '<path d="M44 20Q44 6 60 6Q76 6 76 20Q60 23 44 20Z" fill="#C8102E" stroke="' + E + '" stroke-width="2.4" stroke-linejoin="round"/>' +
        trait("M60 6Q64 8 65 12", E, 2);
    }
    return "";
  }

  function dessin(humeur, tn, n) {
    tn = tn || TENUE_TCHIP;
    var pose = POSES[humeur] || POSES.neutre, devant = humeur === "dodo"; // endormi, il croise les bras devant lui
    var extra = humeur === "joie" ? '<g class="ondes">' + etoile(17, 13, 6) + etoile(103, 12, 5) + '</g>'
      : humeur === "dodo" ? '<g class="ondes">' + trait("M92 16h9l-9 10h9M104 5h6l-6 7h6", E, 2.6) + '</g>'
      : humeur === "triste" ? "" : trait("M104 34l7-5M106 44h8M104 54l7 5", COULEURS.mangue, 4, "ondes");
    return '<ellipse cx="48" cy="94" rx="9.5" ry="5.5" fill="' + E + '"/><ellipse cx="72" cy="94" rx="9.5" ry="5.5" fill="' + E + '"/>' +
      (devant ? "" : bras(pose[0]) + bras(pose[1])) +
      '<clipPath id="mc' + n + '"><path d="' + CORPS + '"/></clipPath>' +
      '<path d="' + CORPS + '" fill="' + COULEURS.corps + '"/>' +
      '<g clip-path="url(#mc' + n + ')"><ellipse cx="72" cy="86" rx="44" ry="20" fill="' + COULEURS.ombre + '" opacity=".45"/>' +
      '<ellipse cx="41" cy="29" rx="13" ry="6.5" fill="#FFFFFF" opacity=".22" transform="rotate(-30 41 29)"/></g>' +
      '<path d="' + CORPS + '" fill="none" stroke="' + E + '" stroke-width="3" stroke-linejoin="round"/>' +
      foulard(tn, "mf" + n) + visage(humeur) +
      (devant ? bras(pose[0]) + bras(pose[1]) : "") +
      chapeau(tn) + extra;
  }

  var api = { dessin: dessin, tenue: tenue, TENUES: TENUES, TENUE_PLUS: TENUE_PLUS, HUMEURS: Object.keys(POSES) };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else racine.TCHIP_MOMO = api;
})(this);

/* Tchip — logique du jeu (sans compte ni serveur de jeu)
 * Trois onglets :
 * - Aujourd'hui : une expression par jour ; chacun commence à son jour 1 (sa première ouverture),
 *   les mêmes expressions dans le même ordre pour tous, seul le numéro du jour dépend de la date de départ.
 *   Étape 1 « Ça veut dire quoi ? » : 4 propositions, 2 essais. Après une erreur, l'indice (phrase d'exemple) s'ouvre.
 *   Étape 2 « D'où ça vient ? » : 4 pays, 1 essai, +1 point. Score sur 4 : 3 (1er essai) ou 1 (2e essai) ou 0, + 1 pour le pays.
 * - Voyager : on choisit un pays, on joue des séries sans limite et on parcourt son lexique par thème.
 * - Carnet : passeport (un tampon par pays), « ton accent » et révisions espacées (apprentissage.js).
 * La progression reste sur l'appareil (localStorage). Les mêmes fichiers tournent sur le web
 * et dans les apps iOS/Android (Capacitor) : les fonctions natives sont optionnelles.
 */
(function () {
  "use strict";

  // ---------- Réglages ----------
  var ADRESSE_PARTAGE = "tchip.app";               // domaine affiché dans les partages et les invitations
  var LIEN_JEU = "https://" + ADRESSE_PARTAGE + "/";
  var ADRESSE_CONTACT = "contact@tchip.app";      // redirigée par Cloudflare Email Routing (voir DEPLOIEMENT.md)
  var API_TCHIP = "https://api.tchip.app";                    // le Worker de api/ : propositions et Tchip+
  var API_PROPOSITIONS = API_TCHIP + "/propositions";         // propositions des joueurs, non publiques
  var TURNSTILE_CLE = "0x4AAAAAAFokpn7_fpWGAq5P";   // clé publique Turnstile (Cloudflare › Turnstile › tchip)
  var SENS_MAX = 3;                                 // sens proposés au maximum pour une expression
  var ESSAIS_SENS = 2;
  var VERSION_APP = "dev";                          // remplacé par la version de package.json au build
  // Expressions publiées en ligne : les apps reçoivent les nouvelles sans mise à jour sur les stores. "" = désactivé.
  var CONTENU_URL = "https://tchip.app/data/expressions.json";
  // Statistiques anonymes (TelemetryDeck, hébergé en UE, sans traçage publicitaire). "" = désactivé.
  var TELEMETRYDECK_APP_ID = "";
  var HEURES_RAPPEL = [7, 9, 12, 18, 20];
  var ID_RAPPEL = 1;                              // ancien rappel unique (annulé à la migration)
  var IDS_RAPPEL = [11, 12, 13, 14, 15, 16, 17];  // un par jour de la semaine, pour varier l'accroche
  // Accroches du rappel : neutres (aucune mention de pays), elles tournent sur la semaine.
  var MESSAGES_RAPPEL = [
    "Ton expression du jour t'attend 🌶️ Tu sais ce qu'elle veut dire ?",
    "Nouveau tchip du jour ! Devine le sens, puis le pays 🌍",
    "Une expression, deux essais. Tu tentes ta chance ? 😏",
    "Garde ta série en vie 🔥 Le tchip du jour est prêt.",
    "Petit défi du jour : trouve ce que ça veut dire 🧠",
    "Fais chauffer ta langue : le tchip du jour est servi 😋",
    "30 secondes, une expression à deviner. On y va ? ⏱️"
  ];

  var TAILLE_SERIE = 8;

  var EXPR_EMBARQUEES = window.TCHIP_EXPRESSIONS || [];
  // BASE : le contenu en français (et ses traductions) ; EXPR, PAYS, THEMES : ce qu'on affiche, dans la langue du joueur.
  var BASE = { expressions: EXPR_EMBARQUEES, pays: window.TCHIP_PAYS || {}, themes: window.TCHIP_THEMES || {}, en: window.TCHIP_EN || null };
  var EXPR = BASE.expressions;
  var PAYS = BASE.pays;
  var THEMES = BASE.themes;
  var CULTURE = window.TCHIP_CULTURE || [];                 // data/culture.js : volet « guide » (usages du pays)
  var CULTURE_CAT = window.TCHIP_CULTURE_CATEGORIES || {};  // catégories : saluer, à table, argent, tabous, usages
  var verifier = window.TCHIP_VERIFIER || null; // verification.js ; sans lui, aucun contenu distant n'est accepté
  var AP = window.TCHIP_APPRENTISSAGE || null;   // apprentissage.js ; sans lui, seul le jeu du jour est proposé
  var SONS = window.TCHIP_SONS || null;          // sons.js : musique et bruitages
  var app = document.getElementById("app");
  var toastEl = document.getElementById("toast");

  // Un pays absent de TCHIP_PAYS ne doit jamais casser le rendu : repli neutre.
  function paysInfo(code) {
    return Object.prototype.hasOwnProperty.call(PAYS, code) ? PAYS[code] : { nom: String(code), drapeau: "🏳️" };
  }
  // Drapeau en image : Windows n'affiche pas les drapeaux emoji (il montre « CI », « ML »…).
  // Si l'image manque (pays reçu en ligne, pas encore dans l'app), on retombe sur l'emoji, inséré comme texte
  // (par un écouteur, pas un onerror dans le HTML : la politique de sécurité interdit tout script en ligne).
  function drapeau(code, taille) {
    return '<img class="drapeau-img' + (taille ? " " + taille : "") + '" src="assets/drapeaux/' + esc(String(code).toLowerCase()) + '.svg"' +
      ' alt="" data-e="' + esc(paysInfo(code).drapeau) + '">';
  }
  document.addEventListener("error", function (ev) {
    var img = ev.target;
    if (img && img.classList && img.classList.contains("drapeau-img")) img.replaceWith(img.getAttribute("data-e") || "");
  }, true); // les erreurs d'image ne remontent pas : on les attrape à la descente

  // Contrôle des données au démarrage (silencieux pour le joueur, visible en console, bloquant au build).
  function verifierDonnees() {
    var pbs = verifier ? verifier(BASE.expressions, BASE.pays, BASE.themes) : [];
    if (verifier && verifier.traduction && BASE.en) pbs = pbs.concat(verifier.traduction(BASE.expressions, BASE.pays, BASE.themes, BASE.en));
    if (pbs.length && window.console && console.error) console.error("Tchip — données à corriger :\n- " + pbs.join("\n- "));
    return pbs;
  }

  // ---------- Stockage prudent ----------
  function lire(cle, defaut) {
    try { var v = localStorage.getItem(cle); return v ? JSON.parse(v) : defaut; } catch (e) { return defaut; }
  }
  function ecrire(cle, val) {
    try { localStorage.setItem(cle, JSON.stringify(val)); } catch (e) { /* stockage indisponible : on joue quand même */ }
    if (cle !== "tchip:contenu") sauvegarderSecours();
  }

  // ---------- Copie de secours native (apps) ----------
  // iOS peut vider le stockage d'une WebView quand le téléphone manque de place : la série 🔥 serait perdue.
  // On garde donc une copie de la progression dans le stockage natif de l'app (plugin Preferences).
  var CLE_SECOURS = "tchip:secours";
  var secoursEnAttente = null;
  function sauvegarderSecours() {
    var prefs = plugin("Preferences");
    if (!prefs) return;
    clearTimeout(secoursEnAttente);
    secoursEnAttente = setTimeout(function () {
      var copie = {};
      try {
        Object.keys(localStorage).forEach(function (k) {
          if (k.indexOf("tchip:") === 0 && k !== "tchip:contenu") copie[k] = localStorage.getItem(k);
        });
      } catch (e) { return; }
      prefs.set({ key: CLE_SECOURS, value: JSON.stringify(copie) }).catch(function () {});
    }, 500);
  }
  function restaurerSecours() {
    var prefs = plugin("Preferences");
    if (!prefs || lire("tchip:stats", null)) return; // stockage intact : rien à faire
    prefs.get({ key: CLE_SECOURS }).then(function (r) {
      var copie = r && r.value ? JSON.parse(r.value) : null;
      if (!copie || !copie["tchip:stats"]) return;
      Object.keys(copie).forEach(function (k) { try { localStorage.setItem(k, copie[k]); } catch (e) {} });
      if (lire("tchip:stats", null)) location.reload(); // seulement si l'écriture a réussi (pas de boucle)
    }).catch(function () {});
  }
  function reglages() {
    var r = lire("tchip:reglages", {});
    return {
      rappel: r.rappel === true, heure: HEURES_RAPPEL.indexOf(r.heure) !== -1 ? r.heure : 9, statsAnonymes: r.statsAnonymes !== false,
      musique: r.musique === true, bruitages: r.bruitages !== false, vibrations: r.vibrations !== false, animations: r.animations !== false,
      theme: r.theme === "clair" || r.theme === "sombre" ? r.theme : "auto",
      langue: r.langue === "fr" || r.langue === "en" ? r.langue : null // null : celle du téléphone
    };
  }
  function changerReglage(cle, val) { var r = reglages(); r[cle] = val; ecrire("tchip:reglages", r); }

  // ---------- Langue : français ou anglais ----------
  // Les textes de l'interface sont écrits en français dans le code ; t() les traduit (langues.js), {x} = valeur à insérer.
  // Les expressions gardent leur forme d'origine ; en anglais, leurs sens, leurres et fiches viennent de data/expressions-en.js.
  var DICO_EN = (window.TCHIP_LANGUES && window.TCHIP_LANGUES.en) || {};
  var L = "fr";
  function t(fr, v) {
    var s = (L === "en" && DICO_EN[fr]) || fr;
    return v ? s.replace(/\{(\w+)\}/g, function (m, k) { return v[k] !== undefined ? v[k] : m; }) : s;
  }
  function langueDuTelephone() {
    try { return /^en\b/i.test(navigator.language || "") ? "en" : "fr"; } catch (e) { return "fr"; } // le français reste la langue du jeu
  }
  function localiser() {
    L = reglages().langue || langueDuTelephone();
    document.documentElement.lang = L;
    var tr = L === "en" ? BASE.en : null;
    if (!tr) { EXPR = BASE.expressions; PAYS = BASE.pays; THEMES = BASE.themes; return; }
    // une expression sans traduction (arrivée en ligne avant la sienne) reste en français
    EXPR = BASE.expressions.map(function (e) {
      var x = tr.expressions && tr.expressions[e.pays + "|" + e.expression];
      return x ? Object.assign({}, e, x) : e;
    });
    PAYS = {}; THEMES = {};
    Object.keys(BASE.pays).forEach(function (c) { PAYS[c] = Object.assign({}, BASE.pays[c], (tr.pays || {})[c]); });
    Object.keys(BASE.themes).forEach(function (k) { THEMES[k] = Object.assign({}, BASE.themes[k], (tr.themes || {})[k]); });
  }

  // ---------- Affichage, sons et vibrations réglables ----------
  function appliquerReglages() {
    var r = reglages(), racine = document.documentElement;
    if (r.theme === "auto") racine.removeAttribute("data-theme");
    else racine.setAttribute("data-theme", r.theme === "sombre" ? "dark" : "light");
    racine.classList.toggle("sans-animation", !r.animations);
    if (SONS) SONS.regler(r);
  }
  function son(nom) { if (SONS) SONS.jouer(nom); }

  // ---------- Contenu distant ----------
  // Accepté seulement s'il est valide et ne retire rien : l'ordre des jours ne doit jamais bouger.
  function contenuAcceptable(c) {
    return !!(verifier && c && Array.isArray(c.expressions) && c.pays && typeof c.pays === "object" && c.themes &&
      c.expressions.length >= EXPR_EMBARQUEES.length && verifier(c.expressions, c.pays, c.themes).length === 0);
  }
  function appliquerContenu(c) {
    if (!contenuAcceptable(c) || c.expressions.length < BASE.expressions.length) return false;
    // des traductions invalides ne bloquent pas les expressions : on garde alors celles qu'on a
    var en = c.en && verifier.traduction && verifier.traduction(c.expressions, c.pays, c.themes, c.en).length === 0 ? c.en : BASE.en;
    BASE = { expressions: c.expressions, pays: c.pays, themes: c.themes, en: en };
    localiser();
    return true;
  }
  function partieCommencee() { return !!(etat && (etat.erreurs.length || etat.sensFini || etat.fini)); }
  var dernierRafraichissement = 0;
  function rafraichirContenu() {
    if (!CONTENU_URL || !window.fetch || Date.now() - dernierRafraichissement < 3600000) return; // au plus une fois par heure
    dernierRafraichissement = Date.now();
    fetch(CONTENU_URL, { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (c) {
        if (!contenuAcceptable(c)) return;
        ecrire("tchip:contenu", c);
        var avant = P && P.e.expression;
        if (!appliquerContenu(c)) return;
        // l'expression du jour a changé (base qui s'allonge) : on l'affiche si la partie n'a pas commencé
        if (onglet === "jour" && !serie && jourAffiche === jourReel && !partieCommencee() && puzzle(jourReel).e.expression !== avant && !document.getElementById("feuille")) {
          chargerJour(jourReel); rendre();
        }
      })
      .catch(function () { /* hors ligne : on garde le contenu connu */ });
  }

  // ---------- Pont natif (apps iOS / Android) ----------
  var Cap = window.Capacitor;
  function estNatif() { return !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform()); }
  function plugin(nom) {
    if (!estNatif() || !Cap.registerPlugin) return null;
    return (Cap.Plugins && Cap.Plugins[nom]) || Cap.registerPlugin(nom);
  }

  // ---------- Statistiques anonymes ----------
  // Un identifiant aléatoire (jamais lié à une personne), renouvelé au bout de 13 mois, haché avant envoi.
  var SESSION = Math.random().toString(36).slice(2, 10);
  function idAnonyme() {
    var id = lire("tchip:id", null);
    if (!id || !id.v || Date.now() - id.cree > 395 * 86400000) {
      id = { v: Math.random().toString(36).slice(2) + Date.now().toString(36), cree: Date.now() };
      ecrire("tchip:id", id);
    }
    return id.v;
  }
  function sha256(txt) {
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt)).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
    });
  }
  function signal(type, donnees) {
    if (!TELEMETRYDECK_APP_ID || !reglages().statsAnonymes || !window.fetch || !window.crypto || !crypto.subtle) return;
    var payload = { plateforme: estNatif() ? Cap.getPlatform() : "web", version: VERSION_APP };
    Object.keys(donnees || {}).forEach(function (k) { payload[k] = String(donnees[k]); });
    sha256(idAnonyme()).then(function (user) {
      var corps = { appID: TELEMETRYDECK_APP_ID, clientUser: user, sessionID: SESSION, type: type, payload: payload };
      if (VERSION_APP === "dev") corps.isTestMode = true;
      return fetch("https://nom.telemetrydeck.com/v2/", {
        method: "POST", mode: "cors", keepalive: true,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify([corps])
      });
    }).catch(function () {});
  }
  // Erreurs JavaScript : remontées (message court, sans donnée personnelle) pour corriger vite.
  var erreursEnvoyees = 0;
  function signalerErreur(message, source) {
    if (erreursEnvoyees++ >= 3) return;
    signal("Erreur.js", { message: String(message || "?").slice(0, 200), source: String(source || "").split("/").pop().slice(0, 80) });
  }
  window.addEventListener("error", function (ev) { signalerErreur(ev.message, (ev.filename || "") + ":" + (ev.lineno || 0)); });
  window.addEventListener("unhandledrejection", function (ev) { signalerErreur(ev.reason && (ev.reason.message || ev.reason), "promesse"); });

  // ---------- Dates ----------
  // Chaque joueur a son propre « jour 1 » : la date de sa première ouverture, gardée sur l'appareil.
  // Tout le monde traverse les mêmes expressions dans le même ordre ; seul le numéro du jour change,
  // selon la date à laquelle on a commencé à jouer.
  function aujUTC() { var d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); }
  function departJoueur() {
    var d = lire("tchip:depart", null);
    if (typeof d === "number") return d;
    d = aujUTC();
    ecrire("tchip:depart", d); // ancré une fois pour toutes, à la toute première ouverture
    return d;
  }
  function numeroDuJour(date) {
    var auj = date ? Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) : aujUTC();
    return Math.max(1, Math.floor((auj - departJoueur()) / 86400000) + 1);
  }
  function dateDuNumero(n) {
    var d = new Date(departJoueur() + (n - 1) * 86400000);
    return d.toLocaleDateString(L === "en" ? "en-GB" : "fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });
  }
  function avantMinuit() {
    var now = new Date();
    var minuit = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    var s = Math.max(0, Math.floor((minuit - now) / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    function p(x) { return (x < 10 ? "0" : "") + x; }
    return p(h) + ":" + p(m) + ":" + p(sec);
  }

  // ---------- Hasard déterministe (même ordre pour tout le monde) ----------
  function aleaSeed(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function melanger(liste, alea) {
    var a = liste.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(alea() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  // Le tchip du jour ne pioche que dans les expressions confirmées : les candidats (data/candidats.js,
  // relus par des gens du pays avant validation) n'alimentent que l'entraînement libre de Voyager.
  function confirmees() { return EXPR.filter(function (e) { return !e.candidat; }); }
  function puzzle(n) {
    var jours = confirmees(), e = jours[(n - 1) % jours.length];
    var alea = aleaSeed(n * 7919);
    var sens = melanger([e.sens].concat(e.leurres), alea);
    // jamais un pays où l'expression s'emploie aussi : la question serait injuste
    var autres = Object.keys(PAYS).filter(function (c) { return c !== e.pays && (e.aussi || []).indexOf(c) === -1; });
    var pays = melanger([e.pays].concat(melanger(autres, alea).slice(0, 3)), alea);
    return { n: n, e: e, sens: sens, pays: pays };
  }

  // ---------- État ----------
  var jourReel = numeroDuJour();
  var jourAffiche = jourReel;
  var P, etat;
  var timer = null;
  var onglet = "jour";      // jour | voyager | carnet
  var paysOuvert = null;    // code du pays affiché dans Voyager
  var serie = null;         // série de questions en cours (Voyager ou révisions)
  var culture = null;       // quiz Culture & Usages en cours (volet « guide »)

  function cleJour(n) { return "tchip:jour:" + n; }
  function chargerJour(n) {
    jourAffiche = n;
    P = puzzle(n);
    etat = lire(cleJour(n), null) || { erreurs: [], sensOk: false, sensFini: false, pays: null, fini: false };
    // les pays proposés au bonus restent ceux affichés, même si de nouveaux pays arrivent entre-temps
    var o = etat.optionsPays;
    if (o && o.length === 4 && o.indexOf(P.e.pays) !== -1 && o.every(function (c) { return Object.prototype.hasOwnProperty.call(PAYS, c); })) P.pays = o;
  }
  function sauver() { ecrire(cleJour(jourAffiche), etat); }

  // score(état, expression) : indépendant de l'état global, pour pouvoir noter n'importe quel jour.
  function score(st, e) {
    var s = 0;
    if (st.sensOk) s += st.erreurs.length === 0 ? 3 : 1;
    if (st.pays && st.pays === e.pays) s += 1;
    return s;
  }

  function stats() {
    return lire("tchip:stats", { joues: 0, trouves: 0, serie: 0, meilleure: 0, dernier: 0, gels: 0, distrib: [0, 0, 0, 0, 0] });
  }
  function enregistrerStats() {
    if (jourAffiche !== jourReel) return; // les archives ne comptent pas
    var s = stats();
    if (s.dernier === jourReel) return;
    s.joues += 1;
    if (etat.sensOk) s.trouves += 1;
    // Série, avec repêchage : un « gel » protège un jour manqué, pour ne pas perdre une longue série pour un oubli.
    var sauvee = false;
    if (s.dernier === jourReel - 1) {
      s.serie += 1;
    } else if (s.dernier === jourReel - 2 && (s.gels || 0) > 0) {
      s.gels = (s.gels || 0) - 1; s.serie += 1; sauvee = true;
    } else {
      s.serie = 1;
    }
    if (s.serie >= 5 && s.serie % 5 === 0) s.gels = Math.min(2, (s.gels || 0) + 1); // un gel gagné à chaque palier de 5 jours
    s.meilleure = Math.max(s.meilleure, s.serie);
    s.dernier = jourReel;
    s.distrib[score(etat, P.e)] += 1;
    ecrire("tchip:stats", s);
    if (sauvee) toast(t("🔥 Série sauvée grâce à un gel !"));
  }
  function serieActuelle() {
    var s = stats();
    return (s.dernier === jourReel || s.dernier === jourReel - 1) ? s.serie : 0;
  }

  // ---------- Savoir du joueur (mots appris, révisions, passeport) ----------
  function savoir() { return lire("tchip:savoir", {}); }
  function exprDuPays(code) { return EXPR.filter(function (e) { return e.pays === code; }); }
  // L'expression du jour reste cachée dans Voyager tant qu'on ne l'a pas jouée : pas de triche, pas de spoiler.
  function cacheeAujourdhui(e) {
    if (e !== puzzle(jourReel).e) return false;
    var st = lire(cleJour(jourReel), null);
    return !(st && st.fini);
  }
  function jouables(liste) { return liste.filter(function (e) { return !cacheeAujourdhui(e); }); }
  function rangPays(code, s) { return AP.rang(AP.progression(exprDuPays(code), s || savoir())); }
  function noterReponse(e, juste) {
    if (!AP) return;
    var s = savoir();
    s[AP.cle(e)] = AP.apresReponse(s[AP.cle(e)], juste, jourReel);
    ecrire("tchip:savoir", s);
  }
  function decouvrirMot(e) {
    var s = savoir();
    if (s[AP.cle(e)]) return;
    s[AP.cle(e)] = AP.decouvrir(null, jourReel);
    ecrire("tchip:savoir", s);
  }
  function aRevoir(s) {
    s = s || savoir();
    return EXPR.filter(function (e) { return AP.aReviser(s[AP.cle(e)], jourReel) && !cacheeAujourdhui(e); });
  }
  function progressions(s) {
    var p = {};
    Object.keys(PAYS).forEach(function (c) { p[c] = AP.progression(exprDuPays(c), s); });
    return p;
  }

  // ---------- Petits utilitaires d'affichage ----------
  function esc(t) {
    return String(t).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("visible");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.classList.remove("visible"); }, Math.max(1800, msg.length * 60));
  }
  // Retour haptique : natif dans les apps (l'API web de vibration n'existe pas sur iPhone).
  // type : "succes", "erreur", ou "tampon" (un coup franc, comme un vrai tampon sur le passeport)
  function vibrer(type) {
    if (!reglages().vibrations) return;
    var h = plugin("Haptics");
    if (h) {
      (type === "tampon" ? h.impact({ style: "HEAVY" }) : h.notification({ type: type === "succes" ? "SUCCESS" : "ERROR" })).catch(function () {});
      return;
    }
    try { if (navigator.vibrate) navigator.vibrate(type === "succes" ? 30 : type === "tampon" ? [50, 40, 90] : 80); } catch (e) {}
  }

  // ---------- Mouvement ----------
  // Tout se coupe si le joueur les coupe dans les réglages, ou si le téléphone demande moins d'animations
  // (le CSS fait pareil de son côté).
  function moinsDeMouvement() {
    if (!reglages().animations) return true;
    try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; }
  }
  // Petits confettis qui jaillissent d'une bonne réponse.
  function confettis(el) {
    if (!el || moinsDeMouvement()) return;
    var r = el.getBoundingClientRect(), h = "";
    var couleurs = ["var(--mangue)", "var(--menthe)", "var(--piment)", "var(--sur-indigo)"];
    for (var i = 0; i < 16; i++) {
      var a = Math.random() * Math.PI * 2, d = 50 + Math.random() * 70;
      h += '<i style="left:' + Math.round(r.left + r.width * (0.15 + Math.random() * 0.7)) + 'px;top:' + Math.round(r.top + r.height / 2) + 'px;' +
        'background:' + couleurs[i % 4] + ';--x:' + Math.round(Math.cos(a) * d) + 'px;--y:' + Math.round(Math.sin(a) * d - 30) + 'px;' +
        '--r:' + Math.round(Math.random() * 540 - 270) + 'deg"></i>';
    }
    var couche = document.createElement("div");
    couche.className = "confettis"; couche.setAttribute("aria-hidden", "true"); couche.innerHTML = h;
    document.body.appendChild(couche);
    setTimeout(function () { couche.remove(); }, 900);
  }
  // Les chiffres marqués data-compte (et data-de, s'ils partent d'ailleurs que 0) défilent jusqu'à leur valeur.
  function animerCompteurs() {
    app.querySelectorAll("[data-compte]").forEach(function (el) {
      var fin = +el.getAttribute("data-compte"), de = +(el.getAttribute("data-de") || 0), t0 = null;
      if (fin === de) return;
      el.textContent = de;
      requestAnimationFrame(function pas(t) {
        if (t0 === null) t0 = t;
        var k = Math.min(1, (t - t0) / 650);
        el.textContent = Math.round(de + (fin - de) * (1 - Math.pow(1 - k, 3)));
        if (k < 1 && el.isConnected) requestAnimationFrame(pas);
      });
    });
  }

  var ICONES = {
    aide: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5"/><path d="M9.3 9.2a2.8 2.8 0 0 1 5.4 1c0 1.9-2.7 2.4-2.7 4"/><path d="M12 17.6h.01"/></svg>',
    stats: '<svg viewBox="0 0 24 24"><path d="M5 20V12M12 20V5M19 20v-5"/></svg>',
    archives: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
    partager: '<svg viewBox="0 0 24 24"><path d="M12 15V3M7.5 7.5 12 3l4.5 4.5"/><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>',
    fermer: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    reglages: '<svg viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/></svg>',
    cloche: '<svg viewBox="0 0 24 24"><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>',
    jour: '<svg viewBox="0 0 24 24"><path d="M12 4c4.7 0 8 2.9 8 6.6s-3.3 6.6-8 6.6c-1 0-2-.1-2.9-.4L5 18.5l1-3.2C4.8 14.1 4 12.4 4 10.6 4 6.9 7.3 4 12 4z"/></svg>',
    voyager: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.5 5.2 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.2-3.5-8.5s1.1-6.1 3.5-8.5z"/></svg>',
    carnet: '<svg viewBox="0 0 24 24"><rect x="5" y="3.5" width="14" height="17" rx="2.5"/><circle cx="12" cy="10.5" r="3"/><path d="M9 16h6"/></svg>',
    retour: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    bulle: '<svg viewBox="0 0 24 24"><path d="M12 3.5c5 0 9 3.3 9 7.5s-4 7.5-9 7.5c-1.1 0-2.2-.2-3.2-.5L4 20l1.3-3.6C3.9 15 3 13.1 3 11c0-4.2 4-7.5 9-7.5z"/><path d="M12 8v6M9 11h6"/></svg>',
    son: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
    inviter: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M19 8v6M16 11h6"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v6"/><path d="M12 7.5h.01"/></svg>',
    cadenas: '<svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/></svg>'
  };

  var WORDMARK = '<svg class="wordmark" viewBox="-8 0 232 100" role="img" aria-label="Tchip"><g class="ink" fill="none" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"><path d="M14 12V54q0 16 16 16"/><path d="M2 32H28"/><path d="M74 36A20 20 0 1 0 74 64"/><path d="M94 10V70M94 48A16 16 0 0 1 126 48V70"/><path d="M146 36V70"/><path d="M168 36V92"/><circle cx="186" cy="52" r="17"/></g><path d="M146 1c6.6 0 11 4.2 11 9.4s-4.4 9.4-11 9.4c-1.4 0-2.7-.2-3.9-.6L136 22l1.4-4.6c-1.6-1.8-2.4-4.2-2.4-7C135 5.2 139.4 1 146 1z" fill="var(--piment)"/></svg>';

  // ---------- Momo, dessiné ----------
  // Le dessin vient de momo.js, partagé avec le générateur d'icônes : le même Momo dans le jeu, l'onglet et l'icône.
  // humeur : joie | neutre | triste | dodo ; pays : code de TCHIP_PAYS pour sa tenue (sinon, la tenue Tchip).
  var MOMO_DESSIN = window.TCHIP_MOMO || null;
  var numMomo = 0; // chaque dessin a ses propres découpes (plusieurs Momo peuvent être à l'écran)
  function mascotte(humeur, id, pays) {
    var corps = MOMO_DESSIN ? MOMO_DESSIN.dessin(humeur, MOMO_DESSIN.tenue(pays, (BASE.pays[pays] || {}).region, estAbonnePlus()), ++numMomo) : "";
    return '<svg class="mascotte"' + (id === false ? '' : ' id="mascotte"') + ' viewBox="0 0 120 120" role="img" aria-label="Momo">' + corps + '</svg>';
  }
  // ---------- Momo, la mascotte ----------
  // Il réagit à ce qui se passe (retour, série, partie parfaite ou ratée) et parle parfois « à la façon du pays » :
  // ses répliques locales sont des expressions déjà relues, marquées momo: "<moment>" dans data/expressions.js.
  // Aucun texte inventé : l'authenticité reste celle de la base.
  function hasard(liste) { return liste[Math.floor(Math.random() * liste.length)]; }
  var MOMO_LIGNES = ["Coucou, moi c'est Momo !", "Tchip !", "On part où aujourd'hui ? 🌍", "À toi de jouer !"];
  // Touché, il dit un mot ; une fois sur trois, un salut d'un pays de la francophonie.
  function momoDit() {
    son("momo-joie");
    var r = Math.random() < 0.34 && repliquePays("salut", [monPays()]);
    if (r) { var x = texteReplique(r); toast(x.brut); return; }
    toast(t(hasard(MOMO_LIGNES)));
  }
  // Une réplique du pays pour ce moment : de préférence d'un des pays donnés (le pays du jour, celui du joueur),
  // sinon de n'importe quel pays. Jamais l'expression du jour tant qu'elle n'est pas jouée (pas de spoiler).
  function repliquePays(moment, preferes) {
    var dispo = EXPR.filter(function (e) { return e.momo === moment && !e.candidat && !cacheeAujourdhui(e); });
    if (!dispo.length) return null;
    for (var i = 0; i < preferes.length; i++) {
      var m = dispo.filter(function (e) { return e.pays === preferes[i]; });
      if (m.length) return hasard(m);
    }
    return hasard(dispo);
  }
  // « Yako ! » 🇨🇮 — Côte d'Ivoire : Courage, désolé pour toi
  function texteReplique(e) {
    var nom = paysInfo(e.pays).nom;
    return {
      texte: "«&nbsp;" + esc(e.expression) + "&nbsp;» " + drapeau(e.pays),
      detail: esc(nom) + " : " + esc(e.sens),
      brut: "« " + e.expression + " » " + nom + " : " + e.sens
    };
  }
  // Une bulle de Momo en haut de l'écran, qui s'efface toute seule. Jamais par-dessus une feuille ouverte.
  // Il babille selon son humeur (sons.js), sauf muet : à l'ouverture, aucun son n'est permis avant le premier
  // toucher (navigateurs, iPhone), et le babil partirait en retard au premier geste.
  var momoMinuteur = null;
  function momoBulle(humeur, texte, detail, muet, pays) {
    if (document.getElementById("feuille")) return false;
    if (!muet) son("momo-" + humeur);
    var ancienne = document.querySelector(".momo-salut");
    if (ancienne) ancienne.remove();
    clearTimeout(momoMinuteur);
    var el = document.createElement("div");
    el.className = "momo-salut"; el.setAttribute("role", "status");
    el.innerHTML = mascotte(humeur, false, pays || monPays()) + '<span>' + texte + (detail ? '<small>' + detail + '</small>' : '') + '</span>';
    document.body.appendChild(el);
    momoMinuteur = setTimeout(function () {
      el.classList.add("partir"); setTimeout(function () { el.remove(); }, 400);
    }, detail ? 3600 : 2600);
    return true;
  }
  function momoReplique(humeur, e, muet) { var x = texteReplique(e); return momoBulle(humeur, x.texte, x.detail, muet, e.pays); } // il porte la tenue du pays dont il parle

  // À l'ouverture (au retour seulement) : il remarque une absence, une partie tardive, sinon il salue.
  var MOMO_SALUTS = ["Bienvenue !", "Content de te revoir !", "Prêt pour le tchip du jour ?", "Salut, c'est Momo !"];
  function momoBonjour() {
    if (document.querySelector(".momo-salut")) return;
    var s = stats(), heure = new Date().getHours(), r;
    if (s.joues && jourReel - s.dernier >= 3) {
      r = Math.random() < 0.5 && repliquePays("bienvenue", [monPays()]);
      return r ? momoReplique("joie", r, true) : momoBulle("joie", t("Te revoilà ! Tu m'as manqué 👀"), "", true);
    }
    if (heure >= 23 || heure < 5) return momoBulle("dodo", t("Encore debout ? Un petit tchip et au lit 😴"), "", true);
    r = Math.random() < 0.4 && repliquePays("salut", [monPays()]);
    return r ? momoReplique("joie", r, true) : momoBulle("joie", t(hasard(MOMO_SALUTS)), "", true);
  }

  // Après le tchip du jour : un palier de série, une partie parfaite, ratée ou rattrapée.
  var PALIERS_SERIE = [3, 7, 14, 30, 50, 100, 200, 365];
  function momoApresPartie() {
    if (jourAffiche !== jourReel) return; // les archives ne font pas réagir Momo
    var sc = score(etat, P.e), st = stats(), preferes = [P.e.pays, monPays()], r;
    if (st.dernier === jourReel && PALIERS_SERIE.indexOf(st.serie) !== -1) {
      return momoBulle("joie", t("{n} jours de suite ! Je suis fier de toi 🔥", { n: st.serie }), "", false, P.e.pays);
    }
    if (sc === 4) {
      r = Math.random() < 0.5 && repliquePays("bravo", preferes);
      return r ? momoReplique("joie", r) : momoBulle("joie", t("Quatre sur quatre, tu m'impressionnes ! 🌶️"), "", false, P.e.pays);
    }
    if (sc === 0) {
      r = repliquePays("courage", preferes);
      return r ? momoReplique("triste", r) : momoBulle("triste", t("Courage ! Même Momo se trompe parfois"), "", false, P.e.pays);
    }
    // sens trouvé au 2e essai : petit à petit, ça rentre
    if (etat.sensOk && etat.erreurs.length && Math.random() < 0.5) {
      r = repliquePays("doucement", preferes);
      if (r) momoReplique("joie", r);
    }
  }

  function motif() {
    // demi-cercles « wax » : piment, mangue, menthe, indigo en alternance
    var c = ["var(--piment)", "var(--mangue)", "var(--menthe)", "var(--indigo)"], s = "";
    for (var i = 0; i < 12; i++) {
      var x = i * 40;
      s += i % 2 === 0
        ? '<path d="M' + x + ' 44a20 20 0 0 1 40 0z" fill="' + c[i % 4] + '"/>'
        : '<circle cx="' + (x + 20) + '" cy="16" r="12" fill="' + c[i % 4] + '"/>';
    }
    return '<svg class="motif" viewBox="0 0 480 44" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + s + '</svg>';
  }

  function enTete() {
    return '<header class="topbar"><div class="marque">' + WORDMARK +
      (estAbonnePlus() ? '<button class="badge-plus" data-act="tchip-plus" data-depuis="entete">Tchip+</button>' : '') + '</div>' +
      '<div class="icons">' +
      '<button class="icon-btn" data-act="archives" aria-label="' + t("Jours précédents") + '">' + ICONES.archives + '</button>' +
      '<button class="icon-btn" data-act="stats" aria-label="' + t("Mes statistiques") + '">' + ICONES.stats + '</button>' +
      '<button class="icon-btn" data-act="aide" aria-label="' + t("Comment jouer") + '">' + ICONES.aide + '</button>' +
      '<button class="icon-btn" data-act="reglages" aria-label="' + t("Réglages") + '">' + ICONES.reglages + '</button>' +
      '</div></header>';
  }

  function ligneDuJour() {
    var serie = serieActuelle();
    var gauche = jourAffiche === jourReel
      ? '<span class="chip">Tchip #' + jourAffiche + ' · ' + esc(dateDuNumero(jourAffiche)) + '</span>'
      : '<span class="chip archive">' + t("Archive") + ' #' + jourAffiche + ' · ' + esc(dateDuNumero(jourAffiche)) + '</span>';
    var droite = serie > 0 ? '<span class="chip serie' + (feterSerie ? ' danse' : '') + '" aria-label="' + t("Série de {n} jours", { n: serie }) + '">' +
      '<span class="flamme" aria-hidden="true">🔥</span> ' + t("{n} j", { n: serie }) + '</span>' : '';
    return '<div class="dayline">' + gauche + droite + '</div>';
  }

  function vies() {
    var s = "";
    for (var i = 0; i < ESSAIS_SENS; i++) {
      var perdue = i >= ESSAIS_SENS - etat.erreurs.length;
      s += '<svg class="vie' + (perdue ? ' perdue' : '') + '" viewBox="0 0 24 20" aria-hidden="true"><path d="M12 1c6 0 11 3.8 11 8.6S18 18 12 18c-1.2 0-2.3-.2-3.4-.5L3 19.5l1.4-4C2.3 14 1 11.9 1 9.6 1 4.8 6 1 12 1z"/></svg>';
    }
    var reste = ESSAIS_SENS - etat.erreurs.length;
    return '<div class="vies">' + s + '<span>' + (reste > 1 ? t("{n} essais", { n: reste }) : reste === 1 ? t("Dernier essai") : t("Plus d'essai")) + '</span></div>';
  }

  // ---------- Navigation ----------
  // Arrivée sur un écran : "de-droite" (on avance), "de-gauche" (on revient), "du-bas" (une série s'ouvre),
  // "place" (même écran, nouvelle étape). null = simple mise à jour (une réponse, le lexique derrière une feuille) : rien ne bouge.
  var entree = null, feterSerie = false;
  var ANIMES = ["anime", "vient-de-droite", "vient-de-gauche", "vient-du-bas"];
  function rendre() {
    rendreEcran();
    var sens = entree; entree = null;
    ANIMES.forEach(function (c) { app.classList.remove(c); }); // une mise à jour juste après une arrivée ne rejoue pas la cascade
    if (!sens || moinsDeMouvement()) return;
    void app.offsetWidth; // relance l'animation même si la classe était déjà là
    app.querySelectorAll(".grille-pays, .lexique, .passeport, .stats-grid, .options, .actions").forEach(function (liste) {
      Array.prototype.forEach.call(liste.children, function (x, i) { x.style.setProperty("--i", Math.min(i, 10)); });
    });
    app.classList.add("anime");
    if (sens !== "place") app.classList.add("vient-" + sens);
    clearTimeout(rendre._t);
    rendre._t = setTimeout(function () { ANIMES.forEach(function (c) { app.classList.remove(c); }); }, 1000);
    animerCompteurs();
  }
  // Point d'entrée unique de l'affichage : l'onglet courant, ou la série en cours (plein écran).
  function rendreEcran() {
    clearInterval(timer);
    document.body.classList.toggle("en-serie", !!serie || !!culture);
    if (AP) barreOnglets();
    if (!EXPR.length) { app.innerHTML = enTete() + '<p class="vide">' + t("Aucune expression chargée.") + '</p>'; return; }
    if (culture) return rendreCulture();
    if (serie) return rendreSerie();
    if (onglet === "voyager") return paysOuvert ? rendrePays() : rendreVoyager();
    if (onglet === "carnet") return rendreCarnet();
    return rendreJour();
  }
  var ORDRE_ONGLETS = { jour: 0, voyager: 1, carnet: 2 };
  function allerA(o, code) {
    var avant = serie ? 99 : ORDRE_ONGLETS[onglet] * 2 + (paysOuvert ? 1 : 0), apres = ORDRE_ONGLETS[o] * 2 + (code ? 1 : 0);
    // ouvrir un pays, c'est toujours aller plus loin ; sinon on glisse dans le sens des onglets
    entree = code && code !== paysOuvert ? "de-droite" : apres > avant ? "de-droite" : apres < avant ? "de-gauche" : "place";
    onglet = o; paysOuvert = code || null; serie = null;
    fermerFeuille(); rendre(); window.scrollTo(0, 0);
    if (code) signal("Pays.ouvert", { pays: code });
  }
  function barreOnglets() {
    var nav = document.getElementById("onglets");
    if (!nav) {
      nav = document.createElement("nav");
      nav.id = "onglets"; nav.className = "onglets";
      document.body.appendChild(nav);
    }
    nav.setAttribute("aria-label", t("Navigation principale"));
    var dus = aRevoir().length;
    nav.innerHTML = [["jour", t("Aujourd'hui")], ["voyager", t("Voyager")], ["carnet", t("Carnet")]].map(function (o) {
      var actif = o[0] === onglet;
      var badge = o[0] === "carnet" && dus ? '<span class="badge" aria-label="' + t("{n} mots à revoir", { n: dus }) + '">' + dus + '</span>' : '';
      return '<button data-onglet="' + o[0] + '"' + (actif ? ' aria-current="page" class="actif"' : '') + '>' + ICONES[o[0]] + '<span>' + o[1] + '</span>' + badge + '</button>';
    }).join("");
  }

  // ---------- Écran du jour ----------
  function rendreJour() {
    if (etat.fini) return rendreResultat();
    var h = enTete() + ligneDuJour();
    h += '<section class="card">' + mascotte("neutre", undefined, monPays()) + // jamais la tenue du pays du jour : ce serait la réponse du bonus
         '<p class="question">' + (etat.sensFini ? t("Bonus · D'où ça vient ?") : t("Ça veut dire quoi ?")) + '</p>' +
         '<h1 class="expression">«&nbsp;' + esc(P.e.expression) + '&nbsp;»</h1>' +
         (etat.sensFini ? '<div class="vies"><span>' + (etat.sensOk ? t("Sens trouvé ✓") + ' ' : t("Sens :") + ' ' + esc(P.e.sens)) + '</span></div>' : vies()) +
         '</section>';

    if (!etat.sensFini) {
      var ouvert = etat.erreurs.length > 0;
      h += '<div class="indice' + (ouvert ? ' ouvert' : '') + '"><b>' + (ouvert ? t("Indice") : t("Indice verrouillé")) + '</b>' +
           (ouvert ? esc(P.e.exemple) : t("Une phrase d'exemple s'ouvre si tu te trompes.")) + '</div>';
      h += '<div class="etape-titre"><h2>' + t("Choisis le bon sens") + '</h2><span>' + (ouvert ? t("1 point") : t("3 points")) + '</span></div>';
      h += '<div class="options">';
      P.sens.forEach(function (txt, i) {
        var faux = etat.erreurs.indexOf(i) !== -1;
        h += '<button class="option' + (faux ? ' faux' : '') + '" data-sens="' + i + '"' + (faux ? ' disabled' : '') + '>' +
             '<span class="lettre">' + (faux ? '✕' : "ABCD"[i]) + '</span><span>' + esc(txt) + '</span></button>';
      });
      h += '</div>';
    } else {
      h += '<div class="etape-titre"><h2>' + t("D'où vient cette expression ?") + '</h2><span>' + t("+1 point") + '</span></div><div class="options">';
      P.pays.forEach(function (code, i) {
        var p = paysInfo(code);
        h += '<button class="option" data-pays="' + i + '">' + drapeau(code, "moyen") + '<span>' + esc(p.nom) + '</span></button>';
      });
      h += '</div>';
    }
    h += pied();
    app.innerHTML = h;
  }

  function pied() {
    return jourAffiche !== jourReel
      ? '<p class="pied">' + t("Partie d'archive : elle ne compte pas dans ta série.") + ' <button data-act="aujourdhui">' + t("Revenir au tchip du jour") + '</button></p>'
      : '';
  }

  function verdict(s) {
    return t(["Aïe, tchip… Demain tu te rattrapes.", "Pas évident celle-là !", "Pas mal du tout.", "T'es chaud aujourd'hui !", "Sans faute. Respect total."][s]);
  }

  function grilleTexte() {
    var g = etat.erreurs.map(function () { return "🟥"; }).join("") + (etat.sensOk ? "🟩" : "");
    return g;
  }

  function textePartage() {
    var s = score(etat, P.e);
    var serie = serieActuelle();
    return "Tchip #" + jourAffiche + " · " + s + "/4\n" +
      "💬 " + grilleTexte() + "\n" +
      "🌍 " + (etat.pays === P.e.pays ? "✅" : "❌") + "\n" +
      (jourAffiche === jourReel && serie > 1 ? "🔥 " + t("Série : {n} jours", { n: serie }) + "\n" : "") +
      t("T'es d'où ?") + " " + ADRESSE_PARTAGE;
  }

  function rendreResultat() {
    var s = score(etat, P.e), p = paysInfo(P.e.pays);
    var h = enTete() + ligneDuJour();
    h += '<section class="resultat">';
    h += '<div class="card score-card">' + mascotte(s >= 3 ? "joie" : s === 0 ? "triste" : "neutre", undefined, P.e.pays) +
         '<p class="question">' + t("Ton score") + '</p>' +
         '<p class="score"><span data-compte="' + s + '">' + s + '</span><small>/4</small></p>' +
         '<p class="verdict">' + verdict(s) + '</p>' +
         '<div class="grille" aria-label="' + t("Grille de partage") + '">💬 ' + grilleTexte() + '&nbsp; 🌍 ' + (etat.pays === P.e.pays ? '✅' : '❌') + '</div>' +
         '</div>';
    h += motif();
    h += '<article class="card fiche">' +
         '<h3>«&nbsp;' + esc(P.e.expression) + '&nbsp;»</h3>' +
         '<p class="origine">' + drapeau(P.e.pays) + ' ' + esc(p.nom) + '</p>' +
         blocSon(P.e) + blocFiche(P.e) +
         '</article>';
    // Le rappel se propose ici, une seule fois, après une partie : c'est là que la permission a du sens (règle Apple).
    var proposerRappel = jourAffiche === jourReel && plugin("LocalNotifications") && !reglages().rappel && !lire("tchip:rappel-propose", false);
    h += '<div class="actions"><button class="btn" data-act="partager">' + ICONES.partager + t("Partager mon score") + '</button>' +
         '<button class="btn secondaire" data-act="defier">' + ICONES.inviter + t("Défier un ami") + '</button>' +
         (AP ? '<button class="btn secondaire" data-voyage="' + esc(P.e.pays) + '">' + ICONES.voyager + t("Plus de mots :") + ' ' + drapeau(P.e.pays) + ' ' + esc(p.nom) + '</button>' : '') +
         (proposerRappel ? '<button class="btn secondaire" data-act="proposer-rappel">' + ICONES.cloche + t("Me rappeler le tchip chaque jour") + '</button>' : '') +
         '<button class="btn secondaire" data-act="archives">' + t("Jouer un jour précédent") + '</button></div>';
    if (jourAffiche === jourReel) {
      var gg = etatGeo(jourReel);
      h += '<section class="card geo-carte"><h3>🌍 ' + t("Devine le pays du jour") + '</h3>' +
           '<p>' + (gg.fini ? (gg.gagne ? t("Trouvé ! Un nouveau pays t'attend demain.") : t("Pas trouvé aujourd'hui. Reviens demain !")) : t("Un second défi : retrouve le pays d'une expression mystère.")) + '</p>' +
           '<button class="btn secondaire" data-act="devine-pays">' + ICONES.voyager + (gg.fini ? t("Voir le résultat") : t("Jouer")) + '</button></section>';
    }
    h += '<section class="card proposer-carte">' +
         '<h3>' + t("Chez toi, on dit quoi ?") + '</h3>' +
         '<p>' + t("Propose une expression de ton pays ou de ton quartier, avec un ou plusieurs sens. Les meilleures deviendront le tchip du jour.") + '</p>' +
         '<button class="btn secondaire" data-act="proposer">' + ICONES.bulle + t("Proposer une expression") + '</button>' +
         '</section>';
    h += carteTchipPlus("resultat");
    if (jourAffiche === jourReel) {
      h += '<p class="prochain">' + t("Prochain tchip dans") + '<strong id="compte">' + avantMinuit() + '</strong></p>';
    }
    h += '</section>' + pied();
    app.innerHTML = h;
    feterSerie = false; // la flamme danse une fois, juste après la partie
    if (jourAffiche === jourReel) {
      timer = setInterval(function () {
        var el = document.getElementById("compte");
        if (!el) return clearInterval(timer);
        if (numeroDuJour() !== jourReel) { location.reload(); return; }
        el.textContent = avantMinuit();
      }, 1000);
    }
  }

  // ---------- Mini-jeu « Devine le pays » ----------
  // Un défi quotidien à part : une expression mystère (différente du tchip du jour),
  // on cherche son pays parmi les 23, avec des indices qui se dévoilent à chaque erreur.
  var ESSAIS_GEO = 4;
  function cleGeo(n) { return "tchip:geo:" + n; }
  function geoIndex(n) { var j = confirmees(); return (n - 1 + Math.floor(j.length / 2)) % j.length; }
  function motGeo(n) { return confirmees()[geoIndex(n)]; }
  function etatGeo(n) { var g = lire(cleGeo(n), null); return g && g.essais ? g : { essais: [], fini: false, gagne: false }; }
  function autreMotGeo(e) {
    var m = confirmees().filter(function (x) { return x.pays === e.pays && x.expression !== e.expression; });
    return m.length ? m[0] : null;
  }
  function indicesGeo(e, nb) {
    var l = [];
    if (nb >= 1) l.push([t("Région"), t(paysInfo(e.pays).region || "Ailleurs")]);
    if (nb >= 2) { var a = autreMotGeo(e); if (a) l.push([t("Un autre mot de ce pays"), "« " + a.expression + " » — " + a.sens]); }
    if (nb >= 3 && paysInfo(e.pays).intro) l.push([t("L'accent"), paysInfo(e.pays).intro]);
    return l;
  }
  function devinerPays(code) {
    var n = jourReel, e = motGeo(n), g = etatGeo(n);
    if (g.fini || g.essais.indexOf(code) !== -1) return;
    if (code === e.pays) {
      g.gagne = true; g.fini = true; ecrire(cleGeo(n), g);
      son("juste"); vibrer("succes");
    } else {
      g.essais.push(code);
      if (g.essais.length >= ESSAIS_GEO) g.fini = true;
      ecrire(cleGeo(n), g);
      son("faux"); vibrer("erreur");
    }
    feuilleDevinePays();
  }
  function texteGeo(n, g) {
    var grille = g.essais.map(function () { return "🟥"; }).join("") + (g.gagne ? "🟩" : "");
    var note = g.gagne ? (g.essais.length + 1) + "/" + ESSAIS_GEO : "X/" + ESSAIS_GEO;
    return t("Devine le pays #{n}", { n: n }) + " · " + note + "\n🌍 " + grille + "\n" + t("T'es d'où ?") + " " + ADRESSE_PARTAGE;
  }
  function feuilleDevinePays() {
    var n = jourReel, e = motGeo(n), g = etatGeo(n), p = paysInfo(e.pays), coups = g.essais.length + 1;
    var h = '<header><h2>' + t("Devine le pays") + '</h2>' + boutonFermer() + '</header>';
    h += '<section class="card geo-mystere"><p class="question">' + t("D'où vient cette expression ?") + '</p>' +
      '<h1 class="expression">« ' + esc(e.expression) + ' »</h1>' +
      '<p class="geo-sens">' + esc(e.sens) + '</p></section>';
    var ind = indicesGeo(e, g.essais.length);
    if (ind.length) {
      h += '<div class="geo-indices">' + ind.map(function (c) {
        return '<p><b>' + c[0] + ' :</b> ' + esc(c[1]) + '</p>';
      }).join("") + '</div>';
    }
    if (g.fini) {
      var verdict = g.gagne ? (coups > 1 ? t("Bravo ! Trouvé en {n} essais.", { n: coups }) : t("Bravo ! Du premier coup !")) : t("Raté ! C'était :");
      h += '<section class="card geo-fin ' + (g.gagne ? 'gagne' : 'rate') + '">' +
        '<p class="geo-verdict">' + verdict + '</p>' +
        '<p class="origine">' + drapeau(e.pays, "moyen") + ' ' + esc(p.nom) + '</p></section>';
      h += '<div class="actions"><button class="btn" data-act="partager-geo">' + ICONES.partager + t("Partager") + '</button></div>';
    } else {
      h += '<p class="geo-essais">' + (ESSAIS_GEO - g.essais.length > 1
        ? t("{n} essais restants", { n: ESSAIS_GEO - g.essais.length }) : t("Dernier essai")) + '</p>';
      regions().forEach(function (reg) {
        h += '<div class="geo-groupe"><span class="geo-region">' + esc(reg.nom) + '</span><div class="geo-grille">';
        reg.codes.forEach(function (c) {
          var faux = g.essais.indexOf(c) !== -1;
          h += '<button class="geo-opt' + (faux ? ' faux' : '') + '" data-geo="' + esc(c) + '"' + (faux ? ' disabled' : '') +
            ' aria-label="' + esc(paysInfo(c).nom) + '">' + drapeau(c, "moyen") + '</button>';
        });
        h += '</div></div>';
      });
    }
    feuille(h, "geo");
  }

  function animerMascotte(cls) {
    var m = document.getElementById("mascotte");
    if (!m) return;
    m.classList.remove("tchip", "joie"); void m.offsetWidth; m.classList.add(cls);
    // puis elle reprend sa respiration
    m.addEventListener("animationend", function fin(ev) {
      if (ev.target !== m) return;
      m.classList.remove(cls); m.removeEventListener("animationend", fin);
    });
  }

  // ---------- Actions ----------
  function choisirSens(i) {
    var txt = P.sens[i];
    if (txt === P.e.sens) {
      etat.sensOk = true; etat.sensFini = true; etat.optionsPays = P.pays; sauver();
      noterReponse(P.e, etat.erreurs.length === 0); // rattrapé au 2e essai : le mot reviendra en révision demain
      var b = app.querySelector('[data-sens="' + i + '"]');
      if (b) { b.classList.add("bon"); b.querySelector(".lettre").textContent = "✓"; }
      app.querySelectorAll("[data-sens]").forEach(function (x) { x.disabled = true; });
      animerMascotte("joie");
      confettis(b);
      son("juste"); vibrer("succes");
      toast(etat.erreurs.length ? t("Bien rattrapé !") : t("Direct ! +3"));
      setTimeout(function () { entree = "place"; rendre(); }, 900);
    } else {
      etat.erreurs.push(i);
      son("faux"); vibrer("erreur");
      if (etat.erreurs.length >= ESSAIS_SENS) {
        etat.sensFini = true; etat.optionsPays = P.pays; sauver();
        noterReponse(P.e, false);
        rendre(); animerMascotte("tchip");
        toast(t("Tchip ! C'était :") + " " + P.e.sens);
      } else {
        sauver(); rendre(); animerMascotte("tchip");
        toast(t("Tchip ! Essaie encore"));
      }
    }
  }

  function choisirPays(i) {
    etat.pays = P.pays[i];
    etat.fini = true;
    sauver();
    var ok = etat.pays === P.e.pays;
    app.querySelectorAll("[data-pays]").forEach(function (b, j) {
      b.disabled = true;
      if (P.pays[j] === P.e.pays) b.classList.add("bon");
      else if (j === i) b.classList.add("faux");
      else b.classList.add("eteint");
    });
    toast(ok ? t("Bien vu ! +1") : t("Raté, c'était {pays}", { pays: paysInfo(P.e.pays).nom }));
    son(ok ? "juste" : "faux"); vibrer(ok ? "succes" : "erreur");
    if (ok) confettis(app.querySelector('[data-pays="' + i + '"]'));
    enregistrerStats();
    signal("Partie.finie", { score: score(etat, P.e), jour: jourAffiche, archive: jourAffiche !== jourReel });
    feterSerie = jourAffiche === jourReel;
    var s = score(etat, P.e);
    setTimeout(function () {
      entree = "place"; rendre(); if (s >= 3) son("fanfare");
      setTimeout(momoApresPartie, 700); // une fois le résultat affiché
    }, 1100);
  }

  var partageEnCours = false; // un seul partage à la fois : les double-taps n'empilent pas d'appels
  var texteSecours = "";      // mémorisé pour le bouton « Copier » de la fenêtre de secours
  function partager() {
    signal("Partage");
    partagerAvecImage(textePartage(), t("Partager mon score"));
  }
  // Une carte-image du résultat (plus belle à poster que du texte), là où le navigateur sait partager un fichier.
  function imageResultat() {
    return new Promise(function (resolve) {
      try {
        var W = 1080, H = 1080, c = document.createElement("canvas");
        c.width = W; c.height = H;
        var x = c.getContext("2d");
        if (!x || !c.toBlob) return resolve(null);
        x.fillStyle = "#FFFBF4"; x.fillRect(0, 0, W, H);
        x.strokeStyle = "#1D1B4F"; x.lineWidth = 16; x.strokeRect(44, 44, W - 88, H - 88);
        x.textAlign = "center"; x.fillStyle = "#1D1B4F";
        x.font = "800 96px system-ui, sans-serif"; x.fillText("tchip", W / 2, 215);
        x.fillStyle = "#5A5778"; x.font = "700 46px system-ui, sans-serif";
        x.fillText("Tchip #" + jourAffiche, W / 2, 292);
        x.fillStyle = "#1D1B4F"; x.font = "800 200px system-ui, sans-serif";
        x.fillText(score(etat, P.e) + " / 4", W / 2, 500);
        x.font = "80px system-ui, sans-serif";
        x.fillText("💬 " + grilleTexte() + "  🌍 " + (etat.pays === P.e.pays ? "✅" : "❌"), W / 2, 630);
        var serie = serieActuelle();
        if (serie > 1) { x.font = "700 58px system-ui, sans-serif"; x.fillText("🔥 " + t("{n} jours", { n: serie }), W / 2, 730); }
        var finir = function () {
          x.fillStyle = "#5A5778"; x.font = "600 50px system-ui, sans-serif";
          x.fillText(ADRESSE_PARTAGE, W / 2, 1000);
          c.toBlob(function (b) { resolve(b); }, "image/png");
        };
        var img = new Image();
        img.onload = function () { x.drawImage(img, W / 2 - 110, 770, 220, 165); finir(); };
        img.onerror = finir;
        img.src = "assets/drapeaux/" + String(P.e.pays).toLowerCase() + ".svg";
      } catch (e) { resolve(null); }
    });
  }
  function partagerAvecImage(texte, titre) {
    if (partageEnCours) return;
    // image seulement là où le partage de fichiers fonctionne (navigateur mobile) ; sinon, le texte habituel
    if (!plugin("Share") && navigator.share && navigator.canShare) {
      partageEnCours = true;
      var relache = function () { partageEnCours = false; };
      setTimeout(relache, 3000);
      imageResultat().then(function (blob) {
        var file = blob ? new File([blob], "tchip.png", { type: "image/png" }) : null;
        if (file && navigator.canShare({ files: [file] })) {
          navigator.share({ files: [file], text: texte }).then(relache, function () { relache(); partagerTexte(texte, titre); });
        } else { relache(); partagerTexte(texte, titre); }
      }).catch(function () { relache(); partagerTexte(texte, titre); });
      return;
    }
    partagerTexte(texte, titre);
  }
  function texteDefi() {
    return t("J'ai fait {s}/4 au Tchip du jour 🌶️ Et toi, t'es d'où ? Bats-moi 👉 {lien}", { s: score(etat, P.e), lien: LIEN_JEU });
  }
  function defierAmi() {
    signal("Defi");
    partagerTexte(texteDefi(), t("Défier un ami"));
  }
  function partagerTexte(texte, titre) {
    if (partageEnCours) return;
    partageEnCours = true;
    // La feuille de partage (native ou navigateur) recouvre la page : rien d'autre n'est cliquable tant
    // qu'elle est ouverte. On relâche après un court délai — ce qui débloque aussi si un partage ne répond
    // jamais, comme dans les navigateurs intégrés de certains réseaux sociaux.
    var relache = function () { partageEnCours = false; };
    setTimeout(relache, 2000);
    var charge = { title: titre, text: texte, url: LIEN_JEU };
    var natif = plugin("Share");
    if (natif) { natif.share({ text: texte, url: LIEN_JEU, dialogTitle: titre }).then(relache, relache); return; }
    try {
      if (navigator.share && (!navigator.canShare || navigator.canShare(charge))) {
        navigator.share(charge).then(relache, function () { copier(texte); });
        return;
      }
    } catch (e) {}
    copier(texte);
  }
  function copier(texte) {
    try {
      navigator.clipboard.writeText(texte).then(
        function () { partageEnCours = false; toast(t("Copié, colle-le où tu veux !")); },
        function () { secours(texte); });
    } catch (e) { secours(texte); }
  }
  // Dernier recours : une fenêtre avec le texte et un bouton « Copier ». Pas de focus automatique sur le
  // champ : sur mobile, cela ferait surgir le clavier et donnerait l'impression d'un écran bloqué.
  function secours(texte) {
    partageEnCours = false;
    texteSecours = texte;
    feuille('<header><h2>' + t("À partager") + '</h2>' + boutonFermer() + '</header><p>' + t("Copie ce texte et colle-le où tu veux :") + '</p><textarea id="partage-texte" rows="5" readonly style="width:100%;font:inherit;padding:10px;border-radius:12px;border:2.5px solid var(--encre);background:var(--surface);color:var(--encre)">' + esc(texte) + '</textarea><div class="actions"><button class="btn" data-act="copier-partage">' + t("Copier") + '</button></div>');
  }
  function copierSecours() {
    var ta = document.getElementById("partage-texte");
    var manuel = function () { if (ta) { ta.focus(); ta.select(); } }; // le navigateur refuse : à copier à la main
    try {
      navigator.clipboard.writeText(texteSecours).then(function () { toast(t("Copié, colle-le où tu veux !")); }, manuel);
    } catch (e) { manuel(); }
  }

  // ---------- Fiche d'une expression, prononciation et voix ----------
  function blocFiche(e) {
    var h = '<dl><div><dt>' + t("Ça veut dire") + '</dt><dd>' + esc(e.sens) + '</dd></div>' +
      '<div><dt>' + t("Exemple") + '</dt><dd class="exemple">«&nbsp;' + esc(e.exemple) + '&nbsp;»</dd></div>' +
      '<div><dt>' + t("Le saviez-vous ?") + '</dt><dd>' + esc(e.fiche) + '</dd></div>';
    if (e.synonymes && e.synonymes.length) {
      h += '<div><dt>' + t("On dit aussi") + '</dt><dd>' + e.synonymes.map(function (s) {
        return '«&nbsp;' + esc(s) + '&nbsp;»';
      }).join(", ") + '</dd></div>';
    }
    if (e.ailleurs && e.ailleurs.length) {
      h += '<div><dt>' + t("Ailleurs, ça veut aussi dire") + '</dt><dd>' + e.ailleurs.map(function (a) {
        return esc(a.sens) + ' <span class="ou">(' + esc(a.ou) + ')</span>';
      }).join("<br>") + '</dd></div>';
    }
    if (e.aussi && e.aussi.length) {
      h += '<div><dt>' + t("Aussi employé") + '</dt><dd>' + e.aussi.map(function (c) { return drapeau(c) + " " + esc(paysInfo(c).nom); }).join(", ") + '</dd></div>';
    }
    return h + '</dl>';
  }
  // Prononciation écrite, et vraie voix enregistrée quand il y en a une, créditée : jamais de voix de synthèse,
  // pour que l'accent soit celui de quelqu'un du pays, pas une imitation.
  function blocSon(e) {
    var h = "";
    if (e.audio) {
      h += '<button class="btn-son" data-son="' + EXPR.indexOf(e) + '">' + ICONES.son +
        '<span>' + t("Écouter") + '<small>' + t("Voix :") + ' ' + esc(e.audio.voix) + (e.audio.ville ? ", " + esc(e.audio.ville) : "") + '</small></span></button>';
    }
    if (e.prononciation) h += '<p class="prononciation">' + t("Se dit&nbsp;:") + ' <i>' + esc(e.prononciation) + '</i></p>';
    return h ? '<div class="bloc-son">' + h + '</div>' : "";
  }
  var sonEnCours = null;
  function jouerSon(e) {
    if (!e || !e.audio) return;
    if (sonEnCours) sonEnCours.pause();
    var a = new Audio(e.audio.fichier), distant = false;
    a.onerror = function () {
      // fichier pas encore embarqué dans l'app (expression reçue en ligne) : on le prend sur le site
      if (!distant && CONTENU_URL) { distant = true; a.src = CONTENU_URL.replace(/data\/expressions\.json$/, "") + e.audio.fichier; a.play().catch(function () {}); }
      else toast(t("Son indisponible pour le moment."));
    };
    sonEnCours = a;
    a.play().catch(function () {});
    signal("Son.ecoute", { pays: e.pays });
  }
  function pastilles(f) {
    var n = f ? f.n : 0, h = "";
    for (var i = 1; i <= 4; i++) h += '<i' + (i <= n ? ' class="plein"' : '') + '></i>';
    return '<span class="pastilles" role="img" aria-label="' + t("Niveau {n} sur 4", { n: n }) + '">' + h + '</span>';
  }
  function etatMot(f) {
    if (!f) return t("Nouveau mot");
    if (!f.v) return t("Découvert : il t'attend dans ta prochaine série");
    var quand = f.d <= jourReel ? t("à revoir aujourd'hui") : t("à revoir dans {n} j", { n: f.d - jourReel });
    return (AP.estMaitrise(f) ? t("Maîtrisé") + " · " : "") + quand;
  }

  // ---------- Voyager ----------
  var ORDRE_REGIONS = ["Afrique de l'Ouest", "Afrique centrale", "Afrique du Nord", "Océan Indien", "Europe", "Amériques et Caraïbes"];
  function regions() {
    var r = {};
    // les régions restent en français dans les données (elles servent à trier) ; seul leur affichage est traduit
    Object.keys(BASE.pays).forEach(function (c) { var nom = BASE.pays[c].region || "Ailleurs"; (r[nom] = r[nom] || []).push(c); });
    function rangRegion(nom) { var i = ORDRE_REGIONS.indexOf(nom); return i === -1 ? 99 : i; }
    return Object.keys(r).sort(function (a, b) { return rangRegion(a) - rangRegion(b); }).map(function (nom) {
      return { nom: t(nom), codes: r[nom].sort(function (a, b) { return exprDuPays(b).length - exprDuPays(a).length; }) };
    });
  }
  function nomRang(r) { return t(AP.NOMS_RANGS[r]); }
  function badgeRang(r) { return r ? '<span class="rang rang-' + r + '">' + nomRang(r) + '</span>' : ''; }
  // Barre de mots maîtrisés, avec un repère à chaque palier de tampon (25, 50, 75 %).
  // En clair, derrière : le chemin parcouru (mots qui avancent) ; en plein, devant : les mots maîtrisés.
  // opts.de / opts.deA : maîtrisés et chemin parcouru avant la série (la barre se remplit depuis là) ;
  // opts.eclat : rang qu'on vient de décrocher.
  function barreProgression(p, opts) {
    opts = opts || {};
    var part = p.total ? p.maitrises / p.total : 0, dernier = AP.SEUILS.length - 1, a = AP.avancement(p);
    var reperes = AP.SEUILS.slice(1, -1).map(function (s, k) {
      return '<b' + (opts.eclat === k + 1 ? ' class="eclat"' : '') + ' style="left:' + Math.round(s * 100) + '%"></b>';
    }).join("");
    return '<span class="barre-prog' + (opts.eclat === dernier ? ' complete' : '') + '" role="img" aria-label="' + t("{n} mots maîtrisés sur {total}, {pct} %", { n: p.maitrises, total: p.total, pct: AP.pourcentage(p) }) + '">' +
      '<i class="en-cours" style="--p:' + a.toFixed(3) + (opts.deA ? ';--de:' + opts.deA.toFixed(3) : '') + '"></i>' +
      '<i style="--p:' + part.toFixed(3) + (opts.de ? ';--de:' + opts.de.toFixed(3) : '') + '"></i>' + reperes + '</span>';
  }
  // Sous la barre : pourquoi le tampon n'est pas encore là, quand des mots avancent.
  function phraseEnCours(p) {
    if (!p.enCours) return "";
    return '<p class="palier">' + (p.enCours > 1
      ? t("{n} mots avancent : retrouve-les les jours suivants pour qu'ils deviennent maîtrisés.", { n: p.enCours })
      : t("1 mot avance : retrouve-le les jours suivants pour qu'il devienne maîtrisé.")) + '</p>';
  }
  function phrasePalier(p) {
    var s = AP.prochainPalier(p);
    if (!s) return t("Tous les mots sont maîtrisés. Respect total !");
    return t(s.manque > 1 ? "Encore <b>{n} mots maîtrisés</b> pour le tampon {rang} ({pct} %)." : "Encore <b>{n} mot maîtrisé</b> pour le tampon {rang} ({pct} %).",
      { n: s.manque, rang: esc(nomRang(s.rang)), pct: s.seuil });
  }
  // Le parcours des 4 tampons, comme un circuit : ce qui est atteint (✓), la prochaine étape visée, et ce qui reste.
  function jalons(p) {
    var r = AP.rang(p);
    var items = AP.SEUILS.slice(1).map(function (seuil, i) {
      var rang = i + 1, etat = rang <= r ? "atteint" : rang === r + 1 ? "cible" : "a-venir";
      return '<li class="jalon rang-' + rang + ' ' + etat + '">' +
        '<span class="rond" aria-hidden="true">' + (rang <= r ? "✓" : t("{pct} %", { pct: Math.round(seuil * 100) })) + '</span>' +
        '<span class="etiquette">' + nomRang(rang) + '</span></li>';
    }).join("");
    return '<ol class="jalons" aria-label="' + t("Parcours des tampons") + '">' + items + '</ol>';
  }
  // Pourcentage du chemin parcouru (jamais 0 dès qu'on a joué) : plus motivant que « 0 % maîtrisés ».
  function teteParcours(p, de) {
    if (!p.vus) return '<span class="part-parcours">' + t("À découvrir") + '</span>';
    var a = Math.round(AP.avancement(p) * 100);
    return '<span class="part-parcours">' + t("{pct} % du parcours", {
      pct: '<span data-compte="' + a + '"' + (de !== undefined ? ' data-de="' + Math.round(de * 100) + '"' : '') + '>' + a + '</span>'
    }) + '</span>';
  }
  function carteRevision() {
    var n = aRevoir().length;
    if (!n) return "";
    return '<button class="carte-revision" data-act="reviser"><span class="ico" aria-hidden="true">🔁</span>' +
      '<span><b>' + (n > 1 ? t("{n} mots à revoir", { n: n }) : t("1 mot à revoir")) + '</b><small>' + t("Une série rapide pour ne pas les oublier") + '</small></span>' +
      '<span class="fleche" aria-hidden="true">→</span></button>';
  }
  function rendreVoyager() {
    var prog = progressions(savoir());
    var h = enTete() +
      '<section class="intro-page"><p class="question">' + t("Voyager") + '</p><h1 class="titre-page">' + t("Tu pars où&nbsp;?") + '</h1>' +
      '<p>' + t("Apprends à parler comme là-bas avant d'y aller. Joue autant que tu veux : chaque pays a ses séries et son lexique.") + '</p></section>' +
      carteRevision();
    regions().forEach(function (reg) {
      h += '<h2 class="region">' + esc(reg.nom) + '</h2><div class="grille-pays">';
      reg.codes.forEach(function (c) {
        var p = paysInfo(c), pr = prog[c];
        h += '<button class="carte-pays" data-voyage="' + esc(c) + '">' +
          drapeau(c, "grand") +
          '<b>' + esc(p.nom) + '</b>' +
          '<span class="compte">' + (pr.total > 1 ? t("{n} mots", { n: pr.total }) : t("1 mot")) +
          (pr.maitrises ? ' · ' + t("{pct} % maîtrisés", { pct: AP.pourcentage(pr) }) : pr.enCours ? ' · ' + texteEnCours(pr.enCours) : '') + '</span>' +
          barreProgression(pr) + badgeRang(AP.rang(pr)) +
          (monPays() === c ? '<span class="chez-toi">' + t("Chez toi") + '</span>' : '') + '</button>';
      });
      h += '</div>';
    });
    app.innerHTML = h;
  }
  function rendrePays() {
    var c = paysOuvert, p = paysInfo(c), s = savoir();
    var liste = exprDuPays(c), visibles = jouables(liste), pr = AP.progression(liste, s), r = AP.rang(pr);
    var h = enTete() +
      '<button class="lien-retour" data-act="retour-voyager">' + ICONES.retour + t("Tous les pays") + '</button>' +
      '<section class="card entete-pays">' +
        drapeau(c, "tres-grand") +
        '<h1 class="titre-page">' + esc(p.nom) + '</h1>' +
        (p.intro ? '<p>' + esc(p.intro) + '</p>' : '') +
        '<div class="niveau">' + (badgeRang(r) || '<span class="rang">' + nomRang(0) + '</span>') +
        teteParcours(pr) + '</div>' + barreProgression(pr) + jalons(pr) +
        '<p class="palier">' + phrasePalier(pr) + '</p>' + phraseEnCours(pr) +
      '</section>' +
      '<div class="actions"><button class="btn" data-act="serie-pays">' + ICONES.voyager + t("Jouer une série") + '</button></div>' +
      '<p class="vide centre">' + t("{n} mots par série. Un mot est maîtrisé quand tu l'as trouvé 3 fois au bon moment : la première fois, le lendemain, puis 3 jours plus tard.", { n: Math.min(TAILLE_SERIE, visibles.length) }) + '</p>';
    if (visibles.length < liste.length) h += '<p class="note-verrou">🔒 ' + t("Une expression de ce pays est le tchip du jour : elle apparaîtra ici quand tu l'auras jouée.") + '</p>';
    h += carteCulture(c);
    h += '<h2 class="region">' + t("Lexique") + '</h2>';
    Object.keys(THEMES).forEach(function (th) {
      var mots = visibles.filter(function (e) { return e.theme === th; });
      if (!mots.length) return;
      h += '<h3 class="theme"><span aria-hidden="true">' + esc(THEMES[th].emoji) + '</span> ' + esc(THEMES[th].nom) + '</h3><ul class="lexique">';
      mots.forEach(function (e) {
        var f = s[AP.cle(e)];
        h += '<li><button class="mot" data-mot="' + EXPR.indexOf(e) + '">' +
          '<span class="mot-expr">' + esc(e.expression) + (e.audio ? ' <span aria-label="' + t("avec enregistrement") + '">🔊</span>' : '') + '</span>' +
          (f ? '<span class="mot-sens">' + esc(e.sens) + '</span>' : '<span class="mot-sens cache">' + t("Touche pour découvrir") + '</span>') +
          pastilles(f) + '</button></li>';
      });
      h += '</ul>';
    });
    h += '<section class="card proposer-carte"><h3>' + t("Il manque un mot&nbsp;?") + '</h3>' +
      '<p>' + t("Tu connais une expression de {pays} qui n'est pas là ? Propose-la : elle sera relue par des gens du pays.", { pays: esc(p.nom) }) + '</p>' +
      '<button class="btn secondaire" data-act="proposer" data-code="' + esc(c) + '">' + ICONES.bulle + t("Proposer une expression") + '</button></section>';
    app.innerHTML = h;
  }
  function feuilleMot(e) {
    if (!e || cacheeAujourdhui(e)) return;
    decouvrirMot(e);
    if (onglet === "voyager" && paysOuvert && !serie) rendre(); // le sens apparaît dans le lexique, derrière la feuille
    var p = paysInfo(e.pays), th = THEMES[e.theme], f = savoir()[AP.cle(e)];
    feuille('<header><h2 class="titre-mot">«&nbsp;' + esc(e.expression) + '&nbsp;»</h2>' + boutonFermer() + '</header>' +
      '<p class="origine">' + drapeau(e.pays) + ' ' + esc(p.nom) + (th ? ' · ' + esc(th.emoji) + ' ' + esc(th.nom) : '') + '</p>' +
      blocSon(e) + '<div class="fiche">' + blocFiche(e) + '</div>' +
      '<div class="maitrise">' + pastilles(f) + '<span>' + etatMot(f) + '</span></div>', "mot");
  }

  // ---------- Culture & Usages (volet « guide ») ----------
  // Un quiz léger sur les usages d'un pays : question → 4 choix → explication. Indépendant du système
  // de maîtrise (on découvre, on ne révise pas). Contenu : data/culture.js.
  function cultureDuPays(code) { return CULTURE.filter(function (x) { return x.pays === code; }); }
  // Tchip+ est actif tant que sa date de fin n'est pas passée (voir « Tchip+ : l'abonnement » plus bas).
  function estAbonnePlus() { var p = etatPlus(); return !!p && p.fin > Date.now(); }
  function cultureJouable(code) {
    var abo = estAbonnePlus();
    return cultureDuPays(code).filter(function (x) { return abo || !x.tchipPlus; });
  }
  function carteCulture(code) {
    var cult = cultureDuPays(code);
    if (!cult.length) return "";
    var plus = cult.filter(function (x) { return x.tchipPlus; }).length, abo = estAbonnePlus();
    var presentes = {}; cult.forEach(function (x) { presentes[x.categorie] = true; });
    var puces = Object.keys(CULTURE_CAT).filter(function (k) { return presentes[k]; }).map(function (k) {
      return '<span class="culture-cat">' + esc(CULTURE_CAT[k].emoji) + ' ' + esc(CULTURE_CAT[k].nom) + '</span>';
    }).join("");
    return '<section class="card culture-carte">' +
      '<h2 class="culture-titre"><span aria-hidden="true">🧭</span> ' + t("Culture & Usages") + '</h2>' +
      '<p>' + t("Les usages à connaître avant d'aller là-bas : saluer, manger, marchander, respecter.") + '</p>' +
      (puces ? '<div class="culture-cats">' + puces + '</div>' : '') +
      (cultureJouable(code).length ? '<button class="btn" data-act="culture">' + ICONES.voyager + t("Découvrir les usages") + '</button>' : '') +
      (plus && !abo ? '<button class="culture-plus" data-act="tchip-plus" data-depuis="culture-carte">🔒 ' + t("{n} questions de plus", { n: plus }) +
        ' <span class="badge-plus">Tchip+</span></button>' : '') +
      '</section>';
  }
  function lancerCulture(code) {
    var items = cultureJouable(code);
    if (!items.length) return;
    var liste = melanger(items, Math.random);
    culture = {
      code: code, i: 0, bonnes: 0, reponse: null,
      questions: liste.map(function (x) {
        var opts = melanger([x.bonne].concat(x.leurres), Math.random);
        return { x: x, options: opts, bonne: opts.indexOf(x.bonne) };
      })
    };
    entree = "du-bas";
    fermerFeuille(); rendre(); window.scrollTo(0, 0);
    signal("Culture.lancee", { pays: code, questions: culture.questions.length });
  }
  function repondreCulture(k) {
    if (!culture || culture.reponse !== null) return;
    var q = culture.questions[culture.i], juste = k === q.bonne;
    culture.reponse = k;
    if (juste) culture.bonnes++;
    son(juste ? "juste" : "faux"); vibrer(juste ? "succes" : "erreur");
    rendre();
    if (juste) confettis(app.querySelector(".option.bon"));
  }
  function suivantCulture() {
    culture.i++; culture.reponse = null;
    if (culture.i >= culture.questions.length) {
      culture.fini = true;
      signal("Culture.finie", { pays: culture.code, bonnes: culture.bonnes, total: culture.questions.length });
    }
    entree = culture.fini ? "place" : "de-droite";
    rendre(); window.scrollTo(0, 0);
  }
  function quitterCulture() {
    var code = culture ? culture.code : paysOuvert;
    culture = null;
    allerA("voyager", code);
  }
  function rendreCulture() {
    if (culture.fini) return rendreFinCulture();
    var q = culture.questions[culture.i], x = q.x, p = paysInfo(culture.code), cat = CULTURE_CAT[x.categorie];
    var rep = culture.reponse, n = culture.questions.length;
    var h = '<div class="serie-haut"><button class="icon-btn" data-act="quitter-culture" aria-label="' + t("Quitter") + '">' + ICONES.fermer + '</button>' +
      '<span class="progression" role="progressbar" aria-valuemin="0" aria-valuemax="' + n + '" aria-valuenow="' + culture.i + '"><i style="--p:' + (culture.i / n).toFixed(3) + ';--de:' + (Math.max(0, culture.i - 1) / n).toFixed(3) + '"></i></span>' +
      '<span class="compteur">' + (culture.i + 1) + '/' + n + '</span></div>';
    h += '<section class="card carte-question"><p class="question">' + drapeau(culture.code) + ' ' + esc(p.nom) +
      (cat ? ' · ' + esc(cat.emoji) + ' ' + esc(cat.nom) : '') + '</p>' +
      '<h1 class="expression culture-q">' + esc(x.question) + '</h1></section>';
    h += '<div class="options">';
    q.options.forEach(function (txt, k) {
      var cls = rep === null ? "" : k === q.bonne ? " bon" : k === rep ? " faux" : " eteint";
      var lettre = rep !== null && k === q.bonne ? '✓' : rep === k ? '✕' : "ABCD"[k];
      h += '<button class="option' + cls + '" data-culrep="' + k + '"' + (rep !== null ? ' disabled' : '') + '>' +
        '<span class="lettre">' + lettre + '</span><span>' + esc(txt) + '</span></button>';
    });
    h += '</div>';
    if (rep !== null) {
      var juste = rep === q.bonne;
      h += '<section class="card retour-reponse ' + (juste ? 'juste' : 'rate') + '">' +
        '<p class="verdict-court">' + (juste ? t("Bien vu !") : t("Pas tout à fait…")) + '</p>' +
        '<p class="sens-rappel">' + esc(x.bonne) + '</p>' +
        '<p class="petit">' + esc(x.explication) + '</p>' +
        '<button class="btn" data-act="suivant-culture">' + (culture.i + 1 < n ? t("Continuer") : t("Voir mon bilan")) + '</button></section>';
    }
    app.innerHTML = h;
    if (rep !== null) {
      var bloc = app.querySelector(".retour-reponse");
      if (bloc && bloc.scrollIntoView) bloc.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }
  function rendreFinCulture() {
    var n = culture.questions.length, b = culture.bonnes, part = b / n, code = culture.code;
    var abo = estAbonnePlus(), plus = cultureDuPays(code).filter(function (x) { return x.tchipPlus; }).length;
    var msg = t(part === 1 ? "Sans faute : tu connais le pays !" : part >= 0.75 ? "Bien joué, tu t'en sors très bien." :
      part >= 0.5 ? "Pas mal : tu repars en sachant des choses." : "L'essentiel, c'est d'avoir appris quelque chose.");
    var h = '<section class="resultat">' +
      '<div class="card score-card">' + mascotte(part >= 0.75 ? "joie" : part === 0 ? "triste" : "neutre", undefined, code) +
      '<p class="question">' + drapeau(code) + ' ' + esc(paysInfo(code).nom) + ' · ' + t("Culture & Usages") + '</p>' +
      '<p class="score"><span data-compte="' + b + '">' + b + '</span><small>/' + n + '</small></p><p class="verdict">' + msg + '</p></div>';
    if (plus && !abo) {
      h += '<div class="card culture-promo">' +
        '<p><b>' + t("Encore {n} questions sur {pays} avec Tchip+", { n: plus, pays: esc(paysInfo(code).nom) }) + '</b></p>' +
        '<p class="petit">' + t("Débloque toutes les coutumes du pays, et les packs des autres pays.") + '</p>' +
        '<button class="btn" data-act="tchip-plus">' + t("Voir Tchip+") + '</button></div>';
    }
    h += motif() + '<div class="actions"><button class="btn secondaire" data-act="quitter-culture">' + t("Terminer") + '</button></div></section>';
    app.innerHTML = h;
    if (!culture.fete) { culture.fete = true; if (part >= 0.75) son("fanfare"); }
  }
  // ---------- Tchip+ : l'abonnement ----------
  // Sans compte : l'abonnement est rattaché à un CODE D'ACTIVATION (TCHIP-XXXX-XXXX-XXXX), créé par le serveur (api/)
  // quand le paiement est confirmé. L'appareil qui paie est activé tout seul ; le code (ou le lien qui le contient)
  // active jusqu'à 3 appareils. Sur l'appareil : { fin (ms), code, source } ; actif tant que fin > maintenant.
  // Le serveur fait foi : l'app le revérifie en ligne de temps en temps (seulement si un achat existe) ; hors ligne,
  // la date de fin suffit. À l'échéance, l'app reprend ses couleurs normales.
  // Où payer : sur le site (tchip.app), la page Tchip+ montre les pass et ouvre le paiement (mobile money, carte…).
  // Dans les apps des stores, jamais de lien vers un paiement extérieur (règles Apple et Google) : l'achat intégré
  // viendra avec RevenueCat. Saisir un code acheté ailleurs : sur Android oui ; sur iPhone, seulement une fois
  // l'achat intégré en place (Apple refuse les « clés de licence » qui contournent son achat).
  var ACTIVATION_DANS_APP = { android: true, ios: false };
  // Le compte reste caché tant que l'envoi d'e-mails n'est pas branché sur le serveur (api/README.md) ; en local, il est ouvert.
  var COMPTE_OUVERT = false;
  var FORMAT_CODE = /^TCHIP-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/; // sans I, O, 0, 1 : rien à confondre
  function etatPlus() {
    var p = lire("tchip:plus", null);
    if (p === true) return { fin: Infinity, source: "test" }; // interrupteur de test (développement)
    return p && typeof p.fin === "number" ? p : null;
  }
  function normaliserCode(s) {
    var c = String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (c.indexOf("TCHIP") === 0) c = c.slice(5);
    return c.length === 12 ? "TCHIP-" + c.slice(0, 4) + "-" + c.slice(4, 8) + "-" + c.slice(8) : "";
  }
  // Identifiant anonyme de l'appareil, pour Tchip+ seulement : tiré au hasard, jamais lié à une personne.
  function appareilPlus() {
    var a = lire("tchip:appareil", null);
    if (typeof a === "string" && /^[0-9a-f]{32}$/.test(a)) return a;
    var o = new Uint8Array(16);
    (window.crypto || {}).getRandomValues ? crypto.getRandomValues(o) : o.forEach(function (x, i) { o[i] = Math.floor(Math.random() * 256); });
    a = Array.prototype.map.call(o, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
    ecrire("tchip:appareil", a);
    return a;
  }
  function plateforme() { return estNatif() ? Cap.getPlatform() : "web"; }
  function activationPermise() { return plateforme() === "web" || ACTIVATION_DANS_APP[plateforme()] === true; }
  function appelPlus(chemin, corps) {
    if (!window.fetch) return Promise.reject(new Error("hors ligne"));
    return fetch(API_TCHIP + chemin, corps ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) } : {})
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { d.statut = r.status; return d; }); });
  }
  // Couleurs Tchip+ (dorées) tant que l'abonnement court ; à l'échéance, retour au gratuit, avec un mot de Momo.
  var plusAffiche = null;
  function appliquerPlus() {
    var actif = estAbonnePlus(), p = etatPlus();
    document.documentElement.classList.toggle("plus", actif);
    if (plusAffiche === true && !actif) rendre();
    if (!actif && p && p.fin !== Infinity && p.fin <= Date.now() && lire("tchip:plus-fin-vue", 0) !== p.fin) {
      ecrire("tchip:plus-fin-vue", p.fin);
      setTimeout(function () { toast(t("Ton Tchip+ est terminé. Merci de l'avoir soutenu 💛")); }, 1200);
    }
    plusAffiche = actif;
  }
  function enregistrerPlus(d, source) {
    if (!d || typeof d.fin !== "number") return false;
    var avant = estAbonnePlus();
    ecrire("tchip:plus", { fin: d.fin, code: d.code || (etatPlus() || {}).code || "", source: source });
    appliquerPlus();
    if (!avant && estAbonnePlus()) {
      rendre();
      son("fanfare");
      setTimeout(function () { momoBulle("joie", t("Bienvenue dans Tchip+ ! 👑"), t("Actif jusqu'au {date}", { date: dateFin(d.fin) })); }, 400);
    }
    return true;
  }
  function dateFin(ms) {
    try { return new Date(ms).toLocaleDateString(L === "en" ? "en-GB" : "fr-FR", { day: "numeric", month: "long", year: "numeric" }); }
    catch (e) { return new Date(ms).toISOString().slice(0, 10); }
  }
  // Revérifie l'abonnement auprès du serveur : seulement si un achat a été lancé ou un code activé (sinon, aucun appel).
  var plusVerifie = 0;
  function rafraichirPlus(force) {
    if (!lire("tchip:plus", null) && !lire("tchip:plus-commande", null)) return Promise.resolve(false); // aucun achat : aucun appel
    if (!force && Date.now() - plusVerifie < 6 * 3600000) return Promise.resolve(false);
    plusVerifie = Date.now();
    return appelPlus("/plus/etat", { appareil: appareilPlus() }).then(function (d) {
      if (d.statut === 200 && typeof d.fin === "number") { ecrire("tchip:plus-commande", null); return enregistrerPlus(d, "web"); }
      return false;
    }).catch(function () { return false; });
  }
  // Retour de la page de paiement : la confirmation peut arriver quelques secondes après ; on réessaie un peu.
  function attendrePaiement(essai) {
    rafraichirPlus(true).then(function (ok) {
      if (ok || estAbonnePlus()) return;
      if (essai < 6) setTimeout(function () { attendrePaiement(essai + 1); }, 3000);
      else toast(t("Paiement pas encore confirmé : Tchip+ s'activera dès qu'il le sera."));
    });
  }
  function activerCode(saisi) {
    var code = normaliserCode(saisi);
    if (!FORMAT_CODE.test(code)) { toast(t("Ce code n'a pas le bon format (TCHIP-XXXX-XXXX-XXXX).")); return Promise.resolve(false); }
    return appelPlus("/plus/activer", { code: code, appareil: appareilPlus() }).then(function (d) {
      if (d.statut === 200 && d.fin > Date.now()) { fermerFeuille(); return enregistrerPlus(d, "code"); }
      toast(d.erreur === "plein" ? t("Ce code est déjà utilisé sur 3 appareils.")
        : d.erreur === "fini" ? t("Ce code a expiré.")
        : d.erreur === "limite" ? t("Trop d'essais : réessaie dans une heure.")
        : t("Code inconnu. Vérifie-le et réessaie."));
      return false;
    }).catch(function () { toast(t("Pas de connexion : réessaie quand tu auras du réseau.")); return false; });
  }
  // Offres (pass) du site : lues sur le serveur, qui fixe les prix. Vide tant que le paiement n'est pas ouvert.
  var offresPlus = null, methodesPlus = [], passChoisi = "";
  // Les moyens de paiement mobile money proposés par Jèko (le serveur dit lesquels sont ouverts).
  var NOMS_METHODES = { wave: "Wave", orange: "Orange Money", mtn: "MTN MoMo", moov: "Moov Money", djamo: "Djamo" };
  function chargerOffres() {
    if (plateforme() !== "web") return;
    appelPlus("/plus/offres").then(function (d) {
      offresPlus = d.statut === 200 && Array.isArray(d.offres) ? d.offres : [];
      methodesPlus = d.statut === 200 && Array.isArray(d.methodes) ? d.methodes.filter(function (m) { return NOMS_METHODES[m]; }) : [];
      if (!methodesPlus.length) offresPlus = []; // pas de moyen de paiement : rien à vendre
      if (feuilleOuverte("tchip-plus")) feuilleTchipPlus();
    }).catch(function () { offresPlus = []; if (feuilleOuverte("tchip-plus")) feuilleTchipPlus(); });
  }
  function prixLisible(o) {
    var n = String(o.prix).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return o.devise === "XOF" || o.devise === "XAF" ? n + " F CFA" : n + " " + esc(o.devise);
  }
  function choisirPass(id) { passChoisi = id; feuilleTchipPlus(); }
  function acheterPass(id, methode) {
    var bouton = document.querySelector('[data-methode="' + methode + '"]');
    if (bouton) { bouton.disabled = true; bouton.textContent = t("Ouverture du paiement…"); }
    appelPlus("/plus/commande", { pass: id, methode: methode, appareil: appareilPlus(), langue: L }).then(function (d) {
      var sure = /^https:\/\//.test(d.url || "") || (API_TCHIP.indexOf("http://") === 0 && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(d.url || "")); // http : en local seulement
      if (d.statut === 200 && sure) {
        ecrire("tchip:plus-commande", { ref: d.ref, cree: Date.now() });
        signal("TchipPlus.commande", { pass: id, methode: methode });
        location.href = d.url;
        return;
      }
      toast(t("Le paiement n'est pas disponible pour le moment. Réessaie plus tard."));
      feuilleTchipPlus();
    }).catch(function () { toast(t("Pas de connexion : réessaie quand tu auras du réseau.")); feuilleTchipPlus(); });
  }

  // ---------- Tchip+ : présentation ----------
  function carteTchipPlus(depuis) {
    if (estAbonnePlus()) return "";
    return '<section class="card plus-carte">' + mascotte("joie", false) +
      '<span class="badge-plus">Tchip+</span>' +
      '<h3>' + t("Va plus loin avec Tchip+") + '</h3>' +
      '<p>' + t("Toutes les coutumes de chaque pays et des packs pour préparer ton voyage. Le tchip du jour reste gratuit, toujours.") + '</p>' +
      '<button class="btn plus" data-act="tchip-plus" data-depuis="' + depuis + '">' + t("Découvrir Tchip+") + '</button></section>';
  }
  function feuilleTchipPlus() {
    var tete = '<header><h2><span class="badge-plus grand">Tchip+</span></h2>' + boutonFermer() + '</header>';
    var p = etatPlus();
    // Abonné : la date de fin, et le code pour l'activer sur un autre appareil.
    if (estAbonnePlus()) {
      return feuille(tete + '<div class="plus-tete">' + mascotte("joie", false) +
        '<p><b>' + t("Tchip+ est actif. Merci de soutenir Tchip 💛") + '</b> ' +
        (p.fin === Infinity ? "" : t("Jusqu'au {date}.", { date: dateFin(p.fin) })) + '</p></div>' +
        (p.code ? '<div class="plus-code"><p class="petit">' + t("Ton code d'activation, pour Tchip+ sur un autre appareil (3 au plus) :") + '</p>' +
          '<p class="code-activation"><span id="code-plus">' + esc(p.code) + '</span><button class="btn-mini" data-act="copier-code-plus">' + t("Copier") + '</button></p>' +
          '<button class="btn secondaire" data-act="partager-code-plus">' + ICONES.partager + t("Envoyer mon lien d'activation") + '</button>' +
          // sur le site, depuis un téléphone Android : activer aussi l'app installée, d'un toucher
          (plateforme() === "web" && /Android/i.test(navigator.userAgent) ? '<a class="btn secondaire" href="tchip://activer?code=' + encodeURIComponent(p.code) + '">' + t("Activer aussi l'app Tchip") + '</a>' : '') +
          '</div>' : '') +
        '<p class="plus-gratuit">' + t("Le tchip du jour reste gratuit, pour toujours.") + '</p>', "tchip-plus");
    }
    var interet = lire("tchip:plus-interet", false) === true, web = plateforme() === "web";
    function avantage(emoji, titre, texte) {
      return '<li><span class="plus-ico" aria-hidden="true">' + emoji + '</span><span><b>' + titre + '</b>' + texte + '</span></li>';
    }
    var h = tete + '<div class="plus-tete">' + mascotte("joie", false) +
      '<p><b>' + t("La version complète de Tchip.") + '</b> ' + t("Pour celles et ceux qui veulent aller plus loin, et soutenir un jeu sans pub ni pistage.") + '</p></div>' +
      '<ul class="plus-liste">' +
      avantage("🧭", t("Toutes les coutumes"), t("Culture & Usages complet, pour chaque pays.")) +
      avantage("🎒", t("Des packs pays"), t("Pour préparer un voyage : les mots et les usages d'un pays, au complet.")) +
      avantage("👑", t("Tchip en or"), t("L'app passe aux couleurs Tchip+, et Momo met sa couronne.")) +
      avantage("💛", t("Un jeu sans pub ni pistage"), t("Ton soutien fait vivre Tchip, et le garde ainsi.")) +
      '</ul>';
    // Sur le site : les pass et leur prix (fixés par le serveur). Dans les apps : pas de paiement extérieur.
    if (web && offresPlus === null) { h += '<p class="plus-gratuit">' + t("Chargement des offres…") + '</p>'; chargerOffres(); }
    else if (web && offresPlus.length) {
      var choisi = offresPlus.filter(function (o) { return o.id === passChoisi; })[0];
      if (choisi) {
        // 2e étape : le moyen de paiement (Jèko envoie ensuite vers l'application mobile money choisie)
        h += '<div class="plus-offre choisi"><div><b>' + esc(choisi.nom) + '</b><span>' + prixLisible(choisi) + '</span></div>' +
          '<button class="btn-mini" data-act="plus-pass" data-pass="">' + t("Changer") + '</button></div>' +
          '<p class="question">' + t("Payer avec :") + '</p><div class="plus-methodes">' + methodesPlus.map(function (m) {
            return '<button class="btn secondaire" data-act="plus-payer" data-pass="' + esc(choisi.id) + '" data-methode="' + m + '">' + esc(NOMS_METHODES[m]) + '</button>';
          }).join("") + '</div>';
      } else {
        h += '<div class="plus-offres">' + offresPlus.map(function (o) {
          return '<div class="plus-offre"><div><b>' + esc(o.nom) + '</b><span>' + prixLisible(o) + '</span></div>' +
            '<button class="btn plus" data-act="plus-pass" data-pass="' + esc(o.id) + '">' + t("Choisir") + '</button></div>';
        }).join("") + '</div>';
      }
      h += '<p class="petit centre">' + t("Paiement sécurisé par mobile money avec Jèko. Sans renouvellement automatique : tu repasses en gratuit à la fin du pass.") + '</p>';
    } else {
      h += interet ? '<p class="plus-note">✓ ' + t("C'est noté : tu le verras ici dès qu'il sera prêt.") + '</p>'
        : '<button class="btn plus" data-act="plus-interet">' + t("Ça m'intéresse") + '</button>';
    }
    h += '<p class="plus-gratuit">' + t("Le tchip du jour reste gratuit, pour toujours.") + '</p>';
    if (activationPermise()) {
      h += '<details class="plus-activer"><summary>' + t("J'ai un code d'activation") + '</summary>' +
        '<form id="form-code-plus"><input id="saisie-code-plus" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="24" placeholder="TCHIP-XXXX-XXXX-XXXX" aria-label="' + t("Code d'activation") + '">' +
        '<button type="submit" class="btn secondaire">' + t("Activer") + '</button></form></details>';
    }
    feuille(h, "tchip-plus");
    var f = document.getElementById("form-code-plus");
    if (f) f.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var champ = document.getElementById("saisie-code-plus"), b = f.querySelector("button");
      b.disabled = true;
      activerCode(champ.value).then(function () { b.disabled = false; });
    });
  }
  // Le lien qui active Tchip+ d'un toucher (sur le site, et dans l'app Android) : à s'envoyer par WhatsApp, SMS, e-mail…
  function partagerCodePlus() {
    var p = etatPlus() || {};
    if (!p.code) return;
    var lien = LIEN_JEU + "?activer=" + encodeURIComponent(p.code);
    partagerTexte(t("Mon lien Tchip+ (à ouvrir sur mon autre appareil) : {lien}", { lien: lien }), t("Envoyer mon lien d'activation"));
  }
  function copierCodePlus() {
    var p = etatPlus() || {};
    try { navigator.clipboard.writeText(p.code).then(function () { toast(t("Code copié !")); }, function () { toast(p.code); }); }
    catch (e) { toast(p.code); }
  }
  function noterInteretPlus() {
    ecrire("tchip:plus-interet", true);
    signal("TchipPlus.interet");
    son("momo-joie");
    feuilleTchipPlus(); // la même feuille, mise à jour
    toast(t("C'est noté ! Merci 💛"));
  }

  // ---------- Compte (facultatif) ----------
  // Un pseudo (jamais de nom ni de prénom), une adresse e-mail activée par un lien reçu par e-mail, un mot de passe.
  // Il sert à retrouver Tchip+ sur un autre téléphone ; la progression du jeu reste sur l'appareil.
  // Le serveur ne garde pas l'adresse en clair. Sur l'appareil : { jeton, pseudo }.
  var compteEtape = { mode: "connexion", email: "", pseudo: "", lien: "", lienTest: "" };
  function session() { var s = lire("tchip:session", null); return s && /^[0-9a-f]{64}$/.test(s.jeton || "") ? s : null; }
  function appelCompte(chemin, corps) {
    corps = Object.assign({ appareil: appareilPlus(), langue: L }, corps);
    return fetch(API_TCHIP + "/compte/" + chemin, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { d.statut = r.status; return d; }); });
  }
  var MESSAGES_COMPTE = {
    "email-invalide": "Cette adresse e-mail n'est pas valide.",
    pseudo: "Choisis un pseudo de 2 à 30 signes (lettres, chiffres, espace, point, tiret).",
    "mot de passe": "Le mot de passe doit faire au moins 8 signes.",
    existe: "Cette adresse a déjà un compte : connecte-toi.",
    robot: "La vérification anti-robot a échoué. Réessaie.",
    limite: "Trop d'essais : réessaie dans une heure.",
    email: "L'envoi d'e-mails n'est pas encore ouvert. Réessaie bientôt.",
    lien: "Ce lien a expiré ou a déjà servi. Demande-en un nouveau.",
    identifiants: "Adresse ou mot de passe incorrect.",
    "non active": "Ton compte n'est pas encore activé : ouvre le lien reçu par e-mail.",
    session: "Ta session a expiré : reconnecte-toi."
  };
  function erreurCompte(d) {
    var m = MESSAGES_COMPTE[d && d.erreur];
    return m ? t(m) : t("Ça n'a pas marché. Vérifie ta connexion et réessaie.");
  }
  // Session ouverte : on la garde, et Tchip+ suit (s'il est permis sur cette plateforme).
  function ouvrirSessionCompte(d) {
    ecrire("tchip:session", { jeton: d.jeton, pseudo: d.pseudo });
    compteEtape = { mode: "connexion", email: "", pseudo: "", lien: "", lienTest: "" };
    if (typeof d.fin === "number" && activationPermise()) enregistrerPlus(d, "compte");
    toast(t("Bienvenue, {pseudo} !", { pseudo: d.pseudo }));
    feuilleCompte();
  }
  // Revérifie la session de temps en temps (et récupère Tchip+ acheté depuis un autre appareil).
  var compteVerifie = 0;
  function rafraichirCompte(force) {
    var s = session();
    if (!s || (!force && Date.now() - compteVerifie < 6 * 3600000)) return;
    compteVerifie = Date.now();
    appelCompte("moi", { jeton: s.jeton }).then(function (d) {
      if (d.statut === 401) { ecrire("tchip:session", null); return; }
      if (d.statut === 200) {
        if (d.pseudo && d.pseudo !== s.pseudo) ecrire("tchip:session", { jeton: s.jeton, pseudo: d.pseudo });
        if (typeof d.fin === "number" && activationPermise()) enregistrerPlus(d, "compte");
      }
    }).catch(function () {});
  }
  // Liens reçus par e-mail : ?verifier=… active le compte, ?reinitialiser=… ouvre le choix d'un nouveau mot de passe.
  function lienCompteDansAdresse(adresse) {
    var v = /[?&]verifier=([0-9a-f]{64})\b/.exec(adresse || ""), r = /[?&]reinitialiser=([0-9a-f]{64})\b/.exec(adresse || "");
    return v ? { but: "verifier", jeton: v[1] } : r ? { but: "reinitialiser", jeton: r[1] } : null;
  }
  function ouvrirLienCompte(l) {
    if (l.but === "reinitialiser") { compteEtape = { mode: "nouveau", email: "", pseudo: "", lien: l.jeton, lienTest: "" }; return feuilleCompte(); }
    toast(t("Activation de ton compte…"));
    appelCompte("verifier", { lien: l.jeton }).then(function (d) {
      if (d.statut === 200) return ouvrirSessionCompte(d);
      toast(erreurCompte(d));
    }).catch(function () { toast(t("Ça n'a pas marché. Vérifie ta connexion et réessaie.")); });
  }

  function feuilleCompte() {
    var s = session(), h = enteteFeuille(t("Mon compte"), true);
    if (s) {
      var p = etatPlus(), fin = p && p.fin !== Infinity ? dateFin(p.fin) : "";
      h += '<div class="plus-tete">' + mascotte("joie", false) + '<p><b>' + esc(s.pseudo) + '</b><br>' +
        (estAbonnePlus() ? (fin ? t("Tchip+ actif jusqu'au {date}.", { date: fin }) : t("Actif")) : t("Pas de Tchip+ en cours.")) + '</p></div>' +
        '<p class="petit">' + t("Sur un nouveau téléphone, connecte-toi avec ton adresse e-mail et ton mot de passe : ton Tchip+ te suit. Ta progression reste sur chaque appareil.") + '</p>' +
        '<div class="actions"><button class="btn secondaire" data-act="compte-deconnexion">' + t("Se déconnecter") + '</button></div>' +
        '<details class="plus-activer"><summary>' + t("Supprimer mon compte") + '</summary><form id="form-compte" class="formulaire" data-but="supprimer">' +
        '<p class="petit">' + t("Ton pseudo, ton adresse (gardée sous forme d'empreinte) et ton mot de passe seront effacés. Un Tchip+ déjà payé reste actif jusqu'à sa fin.") + '</p>' +
        '<input id="c-mdp" type="password" autocomplete="current-password" placeholder="' + t("Mot de passe") + '" aria-label="' + t("Mot de passe") + '">' +
        '<button type="submit" class="btn secondaire danger">' + t("Supprimer définitivement") + '</button></form></details>';
      return feuille(h, "compte");
    }
    var m = compteEtape.mode;
    var champEmail = '<label for="c-email">' + t("Adresse e-mail") + '</label>' +
      '<input id="c-email" type="email" inputmode="email" autocomplete="email" maxlength="254" value="' + esc(compteEtape.email) + '" placeholder="aya@exemple.com">';
    var mdp = function (nouveau) {
      return '<label for="c-mdp">' + (nouveau ? t("Nouveau mot de passe (8 signes au moins)") : t("Mot de passe")) + '</label>' +
        '<input id="c-mdp" type="password" autocomplete="' + (nouveau ? "new-password" : "current-password") + '" maxlength="128">';
    };
    var robot = '<div id="zone-turnstile" class="turnstile"></div>';
    var lienTest = compteEtape.lienTest ? '<p class="petit"><a href="' + esc(compteEtape.lienTest) + '">' + t("Ouvrir le lien (simulation locale)") + '</a></p>' : '';
    h += '<p class="petit">' + t("Facultatif. Un compte sert à retrouver ton Tchip+ sur un autre téléphone. On te demande seulement un pseudo, ton adresse e-mail et un mot de passe. Ton adresse n'est pas gardée en clair.") + '</p>';
    if (m === "attente" || m === "envoye") {
      h += '<div class="plus-tete">' + mascotte("joie", false) + '<p><b>' + (m === "attente" ? t("Vérifie ta boîte mail !") : t("E-mail envoyé")) + '</b><br>' +
        (m === "attente" ? t("On t'a envoyé un lien pour activer ton compte. Il vaut 24 heures. Pense à regarder dans les indésirables.")
          : t("Si un compte existe pour cette adresse, un lien pour choisir un nouveau mot de passe vient de partir. Il vaut 24 heures.")) + '</p></div>' + lienTest +
        '<div class="liens-compte"><button class="lien" data-act="compte-mode" data-mode="connexion">' + t("J'ai déjà un compte") + '</button>' +
        (m === "attente" ? '<button class="lien" data-act="compte-mode" data-mode="inscription">' + t("Renvoyer l'e-mail") + '</button>' : '') + '</div>';
      return feuille(h, "compte");
    }
    h += '<form id="form-compte" class="formulaire form-compte" data-but="' + m + '">';
    if (m === "inscription") {
      h += '<label for="c-pseudo">' + t("Pseudo") + '</label><input id="c-pseudo" maxlength="30" autocomplete="nickname" value="' + esc(compteEtape.pseudo) + '" placeholder="' + t("Ex. : Aya de Yopougon") + '">' +
        champEmail + mdp(true) + robot + '<button type="submit" class="btn">' + t("Créer mon compte") + '</button>';
    } else if (m === "oubli") {
      h += champEmail + robot + '<button type="submit" class="btn">' + t("Recevoir un lien par e-mail") + '</button>';
    } else if (m === "nouveau") {
      h += mdp(true) + '<button type="submit" class="btn">' + t("Changer mon mot de passe") + '</button>';
    } else {
      h += champEmail + mdp(false) + '<button type="submit" class="btn">' + t("Se connecter") + '</button>';
    }
    h += '<p class="erreur-form" id="erreur-compte" role="alert" hidden></p></form><div class="liens-compte">' +
      (m !== "connexion" ? '<button class="lien" data-act="compte-mode" data-mode="connexion">' + t("J'ai déjà un compte") + '</button>' : '') +
      (m !== "inscription" ? '<button class="lien" data-act="compte-mode" data-mode="inscription">' + t("Créer un compte") + '</button>' : '') +
      (m === "connexion" ? '<button class="lien" data-act="compte-mode" data-mode="oubli">' + t("Mot de passe oublié ?") + '</button>' : '') + '</div>';
    feuille(h, "compte");
    if (m === "inscription" || m === "oubli") monterTurnstile();
  }
  function lireChampsCompte() {
    var e = document.getElementById("c-email"), p = document.getElementById("c-pseudo");
    if (e) compteEtape.email = e.value.trim();
    if (p) compteEtape.pseudo = p.value;
  }
  function changerModeCompte(mode) { lireChampsCompte(); compteEtape.mode = mode; compteEtape.lienTest = ""; feuilleCompte(); }
  function envoyerCompte(form) {
    var but = form.getAttribute("data-but"), err = document.getElementById("erreur-compte"), bouton = form.querySelector("button[type=submit]");
    function valeur(id) { var e = document.getElementById(id); return e ? e.value : ""; }
    function remettreRobot() { if (window.turnstile && widgetTurnstile !== null) { try { window.turnstile.reset(widgetTurnstile); } catch (x) {} } jetonTurnstile = ""; }
    function echec(d) { if (err) { err.textContent = erreurCompte(d); err.hidden = false; } else toast(erreurCompte(d)); bouton.disabled = false; remettreRobot(); }
    var s = session();
    lireChampsCompte();
    if (err) err.hidden = true;
    if ((but === "inscription" || but === "oubli") && !jetonTurnstile) return echec({ erreur: "robot" });
    bouton.disabled = true;
    if (but === "supprimer") {
      if (!window.confirm(t("Supprimer ton compte ? C'est définitif."))) { bouton.disabled = false; return; }
      return appelCompte("supprimer", { jeton: s && s.jeton, motDePasse: valeur("c-mdp") }).then(function (d) {
        if (d.statut !== 200) return echec(d);
        ecrire("tchip:session", null); toast(t("Ton compte est supprimé.")); feuilleCompte();
      }).catch(echec);
    }
    if (but === "inscription" || but === "oubli") {
      var corps = but === "inscription"
        ? { pseudo: compteEtape.pseudo, email: compteEtape.email, motDePasse: valeur("c-mdp"), turnstile: jetonTurnstile }
        : { email: compteEtape.email, turnstile: jetonTurnstile };
      return appelCompte(but, corps).then(function (d) {
        if (d.statut !== 200) return echec(d);
        compteEtape.mode = but === "inscription" ? "attente" : "envoye";
        compteEtape.lienTest = d.dev || ""; // en local seulement : le serveur renvoie le lien de l'e-mail simulé
        feuilleCompte();
      }).catch(echec);
    }
    if (but === "nouveau") {
      return appelCompte("reinitialiser", { lien: compteEtape.lien, motDePasse: valeur("c-mdp") }).then(function (d) {
        if (d.statut !== 200) return echec(d);
        ouvrirSessionCompte(d);
      }).catch(echec);
    }
    return appelCompte("connexion", { email: compteEtape.email, motDePasse: valeur("c-mdp") }).then(function (d) {
      if (d.statut !== 200) return echec(d);
      ouvrirSessionCompte(d);
    }).catch(echec);
  }
  function deconnecterCompte() {
    var s = session();
    ecrire("tchip:session", null);
    if (s) appelCompte("deconnexion", { jeton: s.jeton }).catch(function () {});
    toast(t("Tu es déconnecté. Ton Tchip+ reste actif sur ce téléphone jusqu'à sa fin."));
    feuilleCompte();
  }
  // Les formulaires de la feuille changent à chaque étape : un seul écouteur, sur le document.
  document.addEventListener("submit", function (ev) {
    if (ev.target && ev.target.id === "form-compte") { ev.preventDefault(); envoyerCompte(ev.target); }
  });

  // ---------- Séries (Voyager et révisions) ----------
  // retour = { onglet, code, source: "pays" | "revision" } : où revenir, et quoi rejouer.
  function lancerSerie(liste, retour) {
    var s = savoir();
    var choix = AP.composerSerie(jouables(liste), s, jourReel, Math.random, TAILLE_SERIE);
    if (!choix.length) { toast(t("Rien à revoir pour l'instant, reviens demain !")); return; }
    var rangs = {};
    Object.keys(PAYS).forEach(function (c) { rangs[c] = rangPays(c, s); });
    serie = {
      retour: retour, i: 0, bonnes: 0, reponse: null, resultats: [], rangsAvant: rangs, tampons: [],
      avant: retour.source === "pays" ? AP.progression(exprDuPays(retour.code), s) : null, // pour montrer le chemin parcouru au bilan
      questions: choix.map(function (e) { return AP.question(e, jouables(exprDuPays(e.pays)), s, Math.random); })
    };
    entree = "du-bas";
    fermerFeuille(); rendre(); window.scrollTo(0, 0);
  }
  function rejouerSerie() {
    var r = serie.retour;
    lancerSerie(r.source === "pays" ? exprDuPays(r.code) : aRevoir(), r);
  }
  function quitterSerie() {
    var r = serie ? serie.retour : { onglet: "voyager" };
    allerA(r.onglet, r.code);
  }
  function repondre(k) {
    if (!serie || serie.reponse !== null) return;
    var q = serie.questions[serie.i], juste = k === q.bonne;
    var fiche = savoir()[AP.cle(q.e)];
    serie.reponse = k;
    // trouvé avant sa date de révision : on le dit, pour que la règle du jeu soit claire
    serie.tropTot = juste && !AP.compteAujourdhui(fiche, jourReel) ? fiche.d - jourReel : 0;
    if (juste) serie.bonnes++;
    serie.resultats.push({ e: q.e, juste: juste });
    noterReponse(q.e, juste);
    son(juste ? "juste" : "faux"); vibrer(juste ? "succes" : "erreur");
    rendre();
    if (juste) confettis(app.querySelector(".option.bon"));
  }
  function suivant() {
    serie.i++; serie.reponse = null;
    if (serie.i >= serie.questions.length) {
      serie.fini = true;
      var s = savoir();
      serie.tampons = Object.keys(serie.rangsAvant).map(function (c) { return { code: c, rang: rangPays(c, s) }; })
        .filter(function (x) { return x.rang > serie.rangsAvant[x.code]; });
      signal("Serie.finie", { pays: serie.retour.code || "revision", bonnes: serie.bonnes, total: serie.questions.length });
    }
    entree = serie.fini ? "place" : "de-droite";
    rendre(); window.scrollTo(0, 0);
  }
  function rendreSerie() {
    if (serie.fini) return rendreFinSerie();
    var q = serie.questions[serie.i], e = q.e, p = paysInfo(e.pays), rep = serie.reponse, n = serie.questions.length;
    var inverse = q.type === "inverse";
    var h = '<div class="serie-haut"><button class="icon-btn" data-act="quitter-serie" aria-label="' + t("Quitter la série") + '">' + ICONES.fermer + '</button>' +
      '<span class="progression" role="progressbar" aria-valuemin="0" aria-valuemax="' + n + '" aria-valuenow="' + serie.i + '"><i style="--p:' + (serie.i / n).toFixed(3) + ';--de:' + (Math.max(0, serie.i - 1) / n).toFixed(3) + '"></i></span>' +
      '<span class="compteur">' + (serie.i + 1) + '/' + n + '</span></div>';
    h += '<section class="card carte-question"><p class="question">' + drapeau(e.pays) + ' ' + esc(p.nom) + ' · ' +
      (inverse ? t("Comment dit-on…") : t("Ça veut dire quoi ?")) + '</p>' +
      '<h1 class="expression' + (inverse ? ' inverse' : '') + '">' + (inverse ? esc(e.sens) : '«&nbsp;' + esc(e.expression) + '&nbsp;»') + '</h1></section>';
    h += '<div class="options">';
    q.options.forEach(function (txt, k) {
      var cls = rep === null ? "" : k === q.bonne ? " bon" : k === rep ? " faux" : " eteint";
      var lettre = rep !== null && k === q.bonne ? '✓' : rep === k ? '✕' : "ABCD"[k];
      h += '<button class="option' + cls + '" data-rep="' + k + '"' + (rep !== null ? ' disabled' : '') + '>' +
        '<span class="lettre">' + lettre + '</span><span>' + esc(txt) + '</span></button>';
    });
    h += '</div>';
    if (rep !== null) {
      var juste = rep === q.bonne;
      h += '<section class="card retour-reponse ' + (juste ? 'juste' : 'rate') + '">' +
        '<p class="verdict-court">' + (juste ? t("Bien joué !") : t("Pas tout à fait…")) + '</p>' +
        (serie.tropTot ? '<p class="petit">' + t("Déjà vu récemment : ce mot progressera à sa prochaine révision, dans {n} j.", { n: serie.tropTot }) + '</p>' : '') +
        '<h3>«&nbsp;' + esc(e.expression) + '&nbsp;»</h3><p class="sens-rappel">' + esc(e.sens) + '</p>' +
        blocSon(e) +
        '<p class="exemple">«&nbsp;' + esc(e.exemple) + '&nbsp;»</p>' +
        '<p class="petit">' + esc(e.fiche) + '</p>' +
        '<button class="btn" data-act="suivant">' + (serie.i + 1 < n ? t("Continuer") : t("Voir mon bilan")) + '</button></section>';
    }
    app.innerHTML = h;
    if (rep !== null) {
      var bloc = app.querySelector(".retour-reponse");
      if (bloc && bloc.scrollIntoView) bloc.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }
  function rendreFinSerie() {
    var n = serie.questions.length, b = serie.bonnes, part = b / n;
    var msg = t(part === 1 ? "Sans faute, respect total !" : part >= 0.75 ? "Ça rentre, continue comme ça." :
      part >= 0.5 ? "Pas mal. Les mots ratés reviendront demain." : "Courage : c'est en se trompant qu'on retient.");
    var h = '<section class="resultat">' +
      '<div class="card score-card">' + mascotte(part >= 0.75 ? "joie" : part === 0 ? "triste" : "neutre", undefined, serie.retour.source === "pays" ? serie.retour.code : monPays()) +
      '<p class="question">' + t("Série terminée") + '</p><p class="score"><span data-compte="' + b + '">' + b + '</span><small>/' + n + '</small></p><p class="verdict">' + msg + '</p></div>';
    serie.tampons.forEach(function (x) {
      h += '<div class="card nouveau-tampon">' + tampon(x.code, x.rang, false, AP.progression(exprDuPays(x.code), savoir())) +
        '<p><b>' + t("Nouveau tampon !") + '</b><br>' + esc(paysInfo(x.code).nom) + ' : ' + esc(nomRang(x.rang)) + '</p></div>';
    });
    if (serie.retour.source === "pays") {
      var code = serie.retour.code, pr = AP.progression(exprDuPays(code), savoir()), av = serie.avant || pr;
      var gagne = serie.tampons.filter(function (x) { return x.code === code; })[0];
      h += '<div class="card palier-carte"><p class="niveau"><span>' + drapeau(code) + ' ' + esc(paysInfo(code).nom) + '</span>' +
        teteParcours(pr, AP.avancement(av)) + '</p>' +
        barreProgression(pr, { de: av.total ? av.maitrises / av.total : 0, deA: AP.avancement(av), eclat: gagne ? gagne.rang : 0 }) +
        jalons(pr) + '<p class="palier">' + phrasePalier(pr) + '</p>' + phraseEnCours(pr) + '</div>';
    }
    h += motif() + '<h2 class="region">' + t("Les mots de la série") + '</h2><ul class="lexique bilan">' + serie.resultats.map(function (r) {
      return '<li><button class="mot ' + (r.juste ? 'juste' : 'rate') + '" data-mot="' + EXPR.indexOf(r.e) + '">' +
        '<span class="mot-expr">' + (r.juste ? '✓ ' : '✕ ') + esc(r.e.expression) + '</span><span class="mot-sens">' + esc(r.e.sens) + '</span></button></li>';
    }).join("") + '</ul>';
    h += '<div class="actions"><button class="btn" data-act="rejouer-serie">' + ICONES.voyager + t("Encore une série") + '</button>' +
      (serie.tampons.length ? '<button class="btn secondaire" data-act="partager-passeport">' + ICONES.partager + t("Partager mon passeport") + '</button>' : '') +
      '<button class="btn secondaire" data-act="quitter-serie">' + t("Terminer") + '</button></div></section>';
    app.innerHTML = h;
    if (!serie.fete) {
      serie.fete = true;
      if (serie.tampons.length) setTimeout(function () { son("tampon"); vibrer("tampon"); son("fanfare"); }, 550); // quand le tampon touche le papier
      else if (part >= 0.75) son("fanfare");
    }
  }

  // ---------- Carnet : passeport, accent, révisions ----------
  // pr : la progression du pays. Tant que le pays n'est pas complètement maîtrisé, un anneau autour du tampon montre
  // le chemin parcouru : plein pour les mots maîtrisés, clair pour ceux qui avancent. Ainsi un 8/8 se voit tout de suite,
  // même si le tampon, lui, n'arrive qu'avec des mots maîtrisés (3 bonnes réponses sur 3 jours).
  function tampon(code, rang, cliquable, pr) {
    var p = paysInfo(code), enCours = pr ? pr.enCours : 0;
    var titre = rang ? nomRang(rang) : (enCours ? t("En route") : t("À visiter"));
    var detail = !pr || rang >= 4 ? "" : rang ? t("{pct} %", { pct: AP.pourcentage(pr) }) : enCours ? t("{n} en cours", { n: enCours }) : "";
    var a = pr && rang < 4 ? Math.round(AP.avancement(pr) * 100) : 0;
    var cls = "tampon rang-" + rang + (a ? " avec-anneau" : "") + (!rang && enCours ? " en-route" : "");
    var style = a ? ' style="--m:' + AP.pourcentage(pr) + ';--a:' + a + '"' : '';
    var contenu = drapeau(code, "moyen") +
      '<span class="t-nom">' + esc(p.nom) + '</span><span class="t-rang">' + esc(titre) + '</span>' +
      (detail ? '<span class="t-pct">' + detail + '</span>' : '');
    return cliquable
      ? '<button class="' + cls + '"' + style + ' data-voyage="' + esc(code) + '" aria-label="' + esc(p.nom + " : " + titre + (detail ? ", " + detail : "")) + '">' + contenu + '</button>'
      : '<div class="' + cls + '"' + style + '>' + contenu + '</div>';
  }
  function texteEnCours(n) { return n > 1 ? t("{n} mots en cours", { n: n }) : t("1 mot en cours"); }
  function rendreCarnet() {
    var s = savoir(), prog = progressions(s), acc = AP.accent(prog);
    var cles = Object.keys(s), maitrises = cles.filter(function (k) { return AP.estMaitrise(s[k]); }).length;
    var codes = Object.keys(PAYS), nbTampons = codes.filter(function (c) { return AP.rang(prog[c]) > 0; }).length;
    var h = enTete() + '<section class="intro-page"><p class="question">' + t("Carnet") + '</p><h1 class="titre-page">' + t("Ton passeport") + '</h1></section>';
    h += '<section class="card accent-card"><p class="question">' + t("Ton accent") + '</p>';
    if (acc) {
      h += '<p class="accent-phrase">' + drapeau(acc.code, "grand") + '<span>' + phraseAccent(acc, true) + '</span></p>';
    } else {
      h += '<p class="accent-phrase">' + t("Pas encore d'accent…") + '</p><p class="vide">' + t("Maîtrise 3 mots d'un même pays pour attraper ton premier accent.") + '</p>';
    }
    h += '</section><div class="stats-grid">' +
      [[cles.length, t("Mots découverts")], [maitrises, t("Maîtrisés")], [nbTampons, t("Tampons")], [aRevoir(s).length, t("À revoir")]].map(function (x) {
        return '<div class="stat"><b data-compte="' + x[0] + '">' + x[0] + '</b><span>' + x[1] + '</span></div>';
      }).join("") + '</div>';
    h += carteRevision() + '<h2 class="region">' + t("Tampons") + '</h2>' +
      '<p class="legende-paliers">' + t("Pour chaque pays, maîtrise {paliers} de ses mots.", { paliers:
      AP.SEUILS.slice(1).map(function (s, i) { return '<span class="rang rang-' + (i + 1) + '">' + t("{pct} %", { pct: Math.round(s * 100) }) + '</span> ' + nomRang(i + 1); }).join(" · ") }) +
      ' ' + t("Le cercle autour du tampon se remplit à chaque bonne réponse au bon moment.") +
      '</p><div class="passeport">';
    codes.slice().sort(function (a, b) {
      return AP.rang(prog[b]) - AP.rang(prog[a]) || AP.avancement(prog[b]) - AP.avancement(prog[a]);
    }).forEach(function (c) { h += tampon(c, AP.rang(prog[c]), true, prog[c]); });
    h += '</div>';
    h += nbTampons
      ? '<div class="actions"><button class="btn secondaire" data-act="partager-passeport">' + ICONES.partager + t("Partager mon passeport") + '</button></div>'
      : '<p class="vide centre">' + t("Maîtrise 25 % des mots d'un pays pour décrocher ton premier tampon.") + '</p>';
    h += carteTchipPlus("carnet");
    app.innerHTML = h;
  }
  // « Tu parles très ivoirien » ; degre vient d'apprentissage.js (un peu, pas mal, très, complètement)
  function phraseAccent(acc, html) {
    var p = paysInfo(acc.code), nom = esc(p.accent || p.nom);
    return t("Tu parles " + acc.degre + " {a}", { a: html ? "<b>" + nom + "</b>" : nom });
  }
  function textePasseport() {
    var prog = progressions(savoir()), acc = AP.accent(prog);
    var lignes = Object.keys(PAYS).map(function (c) { return { c: c, r: AP.rang(prog[c]) }; })
      .filter(function (x) { return x.r > 0; })
      .sort(function (a, b) { return b.r - a.r; }).slice(0, 8)
      .map(function (x) { return paysInfo(x.c).drapeau + " " + nomRang(x.r); });
    return t("Mon passeport Tchip") + " 🛂\n" + lignes.join("\n") +
      (acc ? "\n" + phraseAccent(acc, false) : "") +
      "\n" + t("T'es d'où ?") + " " + ADRESSE_PARTAGE;
  }

  // ---------- Proposer une expression ----------
  // Envoyée à api.tchip.app (Cloudflare, voir api/) : rien de public, triée par l'équipe et relue par des gens du pays.
  // Turnstile vérifie qu'un humain envoie ; un champ piège invisible attrape les robots les plus simples.
  var brouillon = null, jetonTurnstile = "", widgetTurnstile = null;
  function brouillonVide() { return { expression: "", pays: "", lieu: "", sens: [{ sens: "", ou: "" }], exemple: "", pseudo: "" }; }
  function choixPaysProposition(choisi) {
    var codes = Object.keys(PAYS).sort(function (a, b) { return PAYS[a].nom.localeCompare(PAYS[b].nom, L); });
    // pas d'emoji drapeau ici : une liste déroulante ne peut pas afficher d'image, et Windows montrerait « CI », « ML »
    return '<option value="">' + t("Choisis…") + '</option>' + codes.map(function (c) {
      return '<option value="' + esc(c) + '"' + (c === choisi ? ' selected' : '') + '>' + esc(PAYS[c].nom) + '</option>';
    }).join("") + '<option value="AUTRE"' + (choisi === "AUTRE" ? ' selected' : '') + '>' + t("Un autre pays (précise-le dessous)") + '</option>';
  }
  function lireFormulaire() {
    var f = document.getElementById("form-proposer");
    if (!f) return;
    brouillon.expression = f.elements["p-expression"].value;
    brouillon.pays = f.elements["p-pays"].value;
    brouillon.lieu = f.elements["p-lieu"].value;
    brouillon.exemple = f.elements["p-exemple"].value;
    brouillon.pseudo = f.elements["p-pseudo"].value;
    brouillon.sens = brouillon.sens.map(function (s, i) {
      return { sens: f.elements["p-sens-" + i].value, ou: f.elements["p-ou-" + i] ? f.elements["p-ou-" + i].value : "" };
    });
    ecrire("tchip:brouillon", brouillon);
  }
  function feuilleProposer(codePays) {
    if (!brouillon) brouillon = lire("tchip:brouillon", null) || brouillonVide();
    if (codePays && !brouillon.pays && !brouillon.expression) brouillon.pays = codePays;
    var champsSens = brouillon.sens.map(function (s, i) {
      var opt = ' <span class="opt">' + t("facultatif") + '</span>';
      return '<fieldset class="sens-bloc"><legend>' + (i === 0 ? t("Sens 1 (le plus courant)") : t("Sens {n}", { n: i + 1 })) + '</legend>' +
        '<label for="p-sens-' + i + '">' + t("Ça veut dire…") + '</label>' +
        '<input id="p-sens-' + i + '" name="p-sens-' + i + '" maxlength="90" value="' + esc(s.sens) + '" placeholder="' + (i === 0 ? t("Ex. : une personne très diplômée") : t("Un autre sens")) + '"' + (i === 0 ? ' required' : '') + '>' +
        (i > 0 ? '<label for="p-ou-' + i + '">' + t("Où ou dans quel contexte ?") + opt + '</label>' +
          '<input id="p-ou-' + i + '" name="p-ou-' + i + '" maxlength="60" value="' + esc(s.ou) + '" placeholder="' + t("Ex. : chez les jeunes, au Gabon…") + '">' +
          '<button type="button" class="lien-retirer" data-act="retirer-sens" data-index="' + i + '">' + t("Retirer ce sens") + '</button>' : '') +
        '</fieldset>';
    }).join("");
    var opt = ' <span class="opt">' + t("facultatif") + '</span>';
    feuille('<header><h2>' + t("Propose ton expression") + '</h2>' + boutonFermer() + '</header>' +
      '<p class="vide">' + t("Une expression qu'on dit chez toi et que tout le monde devrait connaître. Elle peut avoir plusieurs sens : ajoute-les tous.") + '</p>' +
      '<form id="form-proposer" class="formulaire" novalidate>' +
      '<label for="p-expression">' + t("L'expression") + '</label>' +
      '<input id="p-expression" name="p-expression" maxlength="60" required value="' + esc(brouillon.expression) + '" placeholder="' + t("Ex. : Long crayon") + '">' +
      '<div class="deux-colonnes">' +
      '<div><label for="p-pays">' + t("Pays") + '</label><select id="p-pays" name="p-pays" required>' + choixPaysProposition(brouillon.pays) + '</select></div>' +
      '<div><label for="p-lieu">' + t("Ville ou région") + opt + '</label><input id="p-lieu" name="p-lieu" maxlength="40" value="' + esc(brouillon.lieu) + '" placeholder="' + t("Ex. : Douala") + '"></div>' +
      '</div>' +
      champsSens +
      (brouillon.sens.length < SENS_MAX ? '<button type="button" class="btn ajout" data-act="ajouter-sens">' + t("+ Ajouter un autre sens") + '</button>' : '') +
      '<label for="p-exemple">' + t("Une phrase d'exemple") + opt + '</label>' +
      '<textarea id="p-exemple" name="p-exemple" maxlength="200" rows="2" placeholder="' + t("Comment on l'emploie au quotidien") + '">' + esc(brouillon.exemple) + '</textarea>' +
      '<label for="p-pseudo">' + t("Ton pseudo, pour te citer") + opt + '</label>' +
      '<input id="p-pseudo" name="p-pseudo" maxlength="30" value="' + esc(brouillon.pseudo) + '" placeholder="' + t("Ex. : Aya de Yopougon") + '">' +
      // piège à robots : invisible et ignoré par les humains (et par les lecteurs d'écran)
      '<div class="piege" aria-hidden="true"><label for="p-site">Site</label><input id="p-site" name="p-site" tabindex="-1" autocomplete="off"></div>' +
      '<div id="zone-turnstile" class="turnstile"></div>' + // pas id="turnstile" : il masquerait window.turnstile
      '<p class="erreur-form" id="erreur-form" role="alert" hidden></p>' +
      '<p class="note-publique">🔒 ' + t("Ta proposition arrive directement chez l'équipe Tchip : elle n'est pas publique. N'y mets ni ton nom complet, ni ton numéro, ni ton adresse.") + '</p>' +
      '<button type="submit" class="btn" id="envoyer-proposition">' + t("Envoyer ma proposition") + '</button>' +
      '</form>', "proposer");
    var f = document.getElementById("form-proposer");
    f.addEventListener("input", lireFormulaire);
    f.addEventListener("submit", function (ev) { ev.preventDefault(); envoyerProposition(); });
    monterTurnstile();
  }
  // Turnstile (Cloudflare) se charge seulement quand on ouvre le formulaire.
  function monterTurnstile() {
    var zone = document.getElementById("zone-turnstile");
    if (!zone || !TURNSTILE_CLE) return;
    jetonTurnstile = "";
    function rendre() {
      try {
        widgetTurnstile = window.turnstile.render(zone, {
          sitekey: TURNSTILE_CLE, language: L, theme: "auto", size: "flexible",
          callback: function (j) { jetonTurnstile = j; },
          "expired-callback": function () { jetonTurnstile = ""; },
          "error-callback": function () { jetonTurnstile = ""; }
        });
      } catch (e) { /* le widget réapparaîtra à la prochaine ouverture */ }
    }
    if (window.turnstile) return rendre();
    if (monterTurnstile.enCours) { monterTurnstile.enCours.push(rendre); return; }
    monterTurnstile.enCours = [rendre];
    var s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = function () { var a = monterTurnstile.enCours; monterTurnstile.enCours = null; a.forEach(function (f) { f(); }); };
    s.onerror = function () { monterTurnstile.enCours = null; };
    document.head.appendChild(s);
  }
  function envoyerProposition() {
    lireFormulaire();
    var err = document.getElementById("erreur-form"), bouton = document.getElementById("envoyer-proposition");
    function erreur(msg) { err.textContent = msg; err.hidden = false; }
    var manque = [];
    if (!brouillon.expression.trim()) manque.push(t("l'expression"));
    if (!brouillon.pays) manque.push(t("le pays"));
    if (!brouillon.sens[0].sens.trim()) manque.push(t("au moins un sens"));
    if (brouillon.pays === "AUTRE" && !brouillon.lieu.trim()) manque.push(t("le nom du pays (dans « Ville ou région »)"));
    if (manque.length) return erreur(t("Il manque {liste}.", { liste: manque.join(", ") }));
    if (!jetonTurnstile) return erreur(t("Vérification anti-robot en cours : attends une seconde, puis réessaie."));

    var donnees = {
      expression: brouillon.expression, pays: brouillon.pays, lieu: brouillon.lieu, exemple: brouillon.exemple, pseudo: brouillon.pseudo,
      sens: brouillon.sens.filter(function (s) { return s.sens.trim(); }), langue: L,
      site: (document.getElementById("p-site") || {}).value || ""
    };
    var corps = new FormData();
    corps.append("donnees", JSON.stringify(donnees));
    corps.append("turnstile", jetonTurnstile);
    err.hidden = true; bouton.disabled = true; bouton.textContent = t("Envoi…");
    fetch(API_PROPOSITIONS, { method: "POST", body: corps }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { return { statut: r.status, d: d }; });
    }).then(function (rep) {
      if (rep.statut === 201) {
        signal("Proposition.envoyee", { pays: brouillon.pays });
        var exp = brouillon.expression.trim();
        // Momo dit merci « à la façon » du pays proposé (ou du joueur), avec une expression relue
        var merci = repliquePays("merci", [brouillon.pays, monPays()]), mx = merci && texteReplique(merci);
        brouillon = brouillonVide(); ecrire("tchip:brouillon", brouillon);
        son("fanfare");
        if (mx) setTimeout(function () { son("momo-joie"); }, 550); // Momo dit merci, après la fanfare
        return feuille('<header><h2>' + t("Merci, c'est envoyé !") + '</h2>' + boutonFermer() + '</header>' +
          (mx ? '<p class="momo-merci">' + mascotte("joie", false, merci.pays) + '<span>' + mx.texte + '<small>' + mx.detail + '</small></span></p>' : '') +
          '<p>' + t("« {exp} » est bien arrivée chez l'équipe Tchip. On la fait relire par des gens du pays avant de la mettre en jeu.", { exp: esc(exp) }) + '</p>' +
          '<button class="btn" data-act="fermer">' + t("Retour au jeu") + '</button>' +
          '<button class="btn secondaire" data-act="nouvelle-proposition">' + t("Proposer une autre expression") + '</button>', "proposition-envoyee");
      }
      var e = rep.d.erreur;
      erreur(e === "limite" ? t("Tu as envoyé beaucoup de propositions : réessaie dans une heure.")
        : e === "robot" ? t("La vérification anti-robot a échoué. Réessaie.")
        : t("Ta proposition n'a pas pu être envoyée. Vérifie les champs et réessaie."));
      remettreBouton();
    }).catch(function () {
      erreur(t("Pas de connexion : ta proposition est gardée ici, réessaie quand tu auras du réseau."));
      remettreBouton();
    });
    function remettreBouton() {
      bouton.disabled = false; bouton.textContent = t("Envoyer ma proposition");
      if (window.turnstile && widgetTurnstile !== null) { try { window.turnstile.reset(widgetTurnstile); } catch (x) {} } // un jeton ne sert qu'une fois
      jetonTurnstile = "";
    }
  }

  // ---------- Feuilles ----------
  function boutonFermer() { return '<button class="icon-btn" data-act="fermer" aria-label="' + t("Fermer") + '">' + ICONES.fermer + '</button>'; }
  // En-tête d'une feuille ; retour : ouverte depuis les réglages, on peut y revenir.
  function enteteFeuille(titre, retour) {
    return (retour ? '<button class="lien-retour" data-act="reglages">' + ICONES.retour + t("Réglages") + '</button>' : '') +
      '<header><h2>' + titre + '</h2>' + boutonFermer() + '</header>';
  }
  function feuille(contenu, nom) {
    // la même feuille, mise à jour (un interrupteur, un champ ajouté) : on change son contenu sans la refaire monter
    var ouverte = nom && feuilleOuverte(nom) && document.querySelector("#feuille .feuille");
    if (ouverte) { ouverte.innerHTML = contenu; return; }
    fermerFeuille();
    var fond = document.createElement("div");
    fond.className = "feuille-fond"; fond.id = "feuille";
    fond.setAttribute("data-feuille", nom || "");
    fond.innerHTML = '<div class="feuille" role="dialog" aria-modal="true">' + contenu + '</div>';
    fond.addEventListener("click", function (ev) { if (ev.target === fond) fermerFeuille(true); });
    document.body.appendChild(fond);
    var f = fond.querySelector("[data-act='fermer']"); if (f) f.focus();
  }
  // anime : fermée par le joueur (bouton, fond, Échap, retour), la feuille redescend.
  // Sinon (une autre feuille s'ouvre, on change d'écran), elle disparaît tout de suite.
  function fermerFeuille(anime) {
    var f = document.getElementById("feuille");
    if (!f) return;
    if (!anime || moinsDeMouvement()) { f.remove(); return; }
    f.removeAttribute("id"); f.classList.add("sortie"); // plus « ouverte » : une autre feuille peut s'ouvrir aussitôt
    setTimeout(function () { f.remove(); }, 200);
  }
  function feuilleOuverte(nom) { var f = document.getElementById("feuille"); return !!f && (!nom || f.getAttribute("data-feuille") === nom); }

  // ---------- Rappel quotidien (notification locale, programmée sur l'appareil : aucun serveur) ----------
  function programmerRappel(heure) {
    var ln = plugin("LocalNotifications");
    if (!ln) return Promise.resolve(false);
    var aAnnuler = IDS_RAPPEL.concat([ID_RAPPEL]).map(function (id) { return { id: id }; });
    return ln.cancel({ notifications: aAnnuler }).catch(function () {}).then(function () {
      // 7 rappels, un par jour de la semaine (weekday 1..7), chacun avec une accroche différente.
      return ln.schedule({ notifications: IDS_RAPPEL.map(function (id, i) {
        return {
          id: id,
          title: "Tchip",
          body: t(MESSAGES_RAPPEL[i]),
          schedule: { on: { weekday: i + 1, hour: heure, minute: 0 }, allowWhileIdle: true },
          isExactNotification: false // pas d'alarme exacte : aucune permission spéciale sur Android
        };
      }) });
    }).then(function () { return true; });
  }
  function activerRappel(heure) {
    var ln = plugin("LocalNotifications");
    if (!ln) return Promise.resolve(false);
    return ln.requestPermissions().then(function (p) {
      if (p.display !== "granted") {
        changerReglage("rappel", false);
        toast(t("Notifications refusées : tu peux les autoriser dans les réglages du téléphone."));
        return false;
      }
      return programmerRappel(heure).then(function () {
        changerReglage("rappel", true); changerReglage("heure", heure);
        toast(t("Rappel activé : chaque jour à {h} h", { h: heure }));
        signal("Rappel.active", { heure: heure });
        return true;
      });
    }).catch(function () { toast(t("Impossible d'activer le rappel.")); return false; });
  }
  function desactiverRappel() {
    var ln = plugin("LocalNotifications");
    changerReglage("rappel", false);
    if (ln) ln.cancel({ notifications: IDS_RAPPEL.concat([ID_RAPPEL]).map(function (id) { return { id: id }; }) }).catch(function () {});
    signal("Rappel.desactive");
  }
  // Au lancement : si le joueur a coupé les notifications ou réinstallé l'app, on remet tout d'aplomb.
  function verifierRappel() {
    var ln = plugin("LocalNotifications");
    if (!ln || !reglages().rappel) return;
    ln.checkPermissions().then(function (p) {
      if (p.display !== "granted") { changerReglage("rappel", false); return; }
      return ln.getPending().then(function (r) {
        var present = (r.notifications || []).some(function (n) { return IDS_RAPPEL.indexOf(n.id) !== -1; });
        if (!present) return programmerRappel(reglages().heure);
      });
    }).catch(function () {});
  }

  // ---------- Réglages ----------
  // Général : sons, vibrations, affichage, rappel. Divers : langue, règles, invitations, à propos, confidentialité.
  function interrupteur(act, actif, titre, detail) {
    return '<div class="reglage"><div><b>' + titre + '</b><span>' + detail + '</span></div>' +
      '<button class="interrupteur" role="switch" aria-checked="' + (actif ? "true" : "false") + '" aria-label="' + titre + '" data-act="' + act + '"><span></span></button></div>';
  }
  // Choix entre quelques valeurs (thème, langue) : des boutons côte à côte.
  function segments(reglage, valeur, options, titre) {
    return '<div class="reglage"><div><b>' + titre + '</b></div><div class="segments" role="radiogroup" aria-label="' + titre + '">' +
      options.map(function (o) {
        return '<button role="radio" aria-checked="' + (o[0] === valeur) + '" data-act="choix" data-reglage="' + reglage + '" data-valeur="' + o[0] + '"' +
          (o[2] ? ' lang="' + o[2] + '"' : '') + '>' + o[1] + '</button>';
      }).join("") + '</div></div>';
  }
  function ligneLien(act, icone, titre, detail) {
    return '<button class="reglage lien" data-act="' + act + '"><span class="ico" aria-hidden="true">' + icone + '</span>' +
      '<span class="texte"><b>' + titre + '</b>' + (detail ? '<span>' + detail + '</span>' : '') + '</span><span class="chevron" aria-hidden="true">›</span></button>';
  }
  function peutVibrer() { return !!(plugin("Haptics") || navigator.vibrate); }
  function feuilleReglages() {
    var r = reglages();
    var h = enteteFeuille(t("Réglages")) +
      '<div class="groupe">' + ligneLien("tchip-plus", '<span class="badge-plus mini">+</span>', "Tchip+",
        estAbonnePlus() ? (etatPlus().fin === Infinity ? t("Actif") : t("Actif jusqu'au {date}", { date: dateFin(etatPlus().fin) }))
          : t("Toutes les coutumes, des packs pays, Tchip en or")) + '</div>' +
      '<h3 class="groupe-titre">' + t("Général") + '</h3><div class="groupe">';
    if (SONS && SONS.disponible) {
      h += interrupteur("musique", r.musique, t("Musique"), t("Une petite boucle de balafon pendant que tu joues.")) +
        interrupteur("bruitages", r.bruitages, t("Bruitages"), t("Bonne réponse, tchip, tampon…"));
    }
    if (peutVibrer()) h += interrupteur("vibrations", r.vibrations, t("Vibrations"), t("Un petit retour sous le doigt quand tu réponds."));
    h += interrupteur("animations", r.animations, t("Animations"), t("Confettis, glissements, tampons qui s'impriment."));
    h += segments("theme", r.theme, [["auto", t("Auto")], ["clair", t("Clair")], ["sombre", t("Sombre")]], t("Thème"));
    if (plugin("LocalNotifications")) {
      h += interrupteur("rappel", r.rappel, t("Rappel quotidien"), t("Une notification quand le tchip du jour est prêt."));
      if (r.rappel) {
        h += '<label class="reglage"><div><b>' + t("Heure du rappel") + '</b></div><select data-reglage="heure">' +
          HEURES_RAPPEL.map(function (x) { return '<option value="' + x + '"' + (x === r.heure ? " selected" : "") + '>' + t("{h} h", { h: x }) + '</option>'; }).join("") +
          '</select></label>';
      }
    }
    if (TELEMETRYDECK_APP_ID) {
      h += interrupteur("stats-anonymes", r.statsAnonymes, t("Statistiques anonymes"), t("Aide à améliorer le jeu. Sans pub ni traçage, rien qui t'identifie."));
    }
    h += '</div><h3 class="groupe-titre">' + t("Divers") + '</h3><div class="groupe">' +
      segments("langue", L, [["fr", "Français", "fr"], ["en", "English", "en"]], t("Langue")) +
      (COMPTE_OUVERT || session() ? ligneLien("compte", ICONES.inviter, t("Mon compte"), session() ? esc(session().pseudo) : t("Facultatif : retrouver Tchip+ sur un autre téléphone")) : "") +
      ligneLien("demander-pays", ICONES.voyager, t("Mon pays"), monPays() ? paysInfo(monPays()).nom : t("Non renseigné")) +
      ligneLien("regles", ICONES.aide, t("Règles du jeu")) +
      ligneLien("inviter", ICONES.inviter, t("Inviter des amis"), t("Par message, WhatsApp, réseaux sociaux…")) +
      ligneLien("a-propos", ICONES.info, t("À propos"), t("Version {v}", { v: esc(VERSION_APP) })) +
      ligneLien("confidentialite", ICONES.cadenas, t("Confidentialité")) +
      '</div><button class="btn danger" data-act="effacer">' + t("Effacer mes données") + '</button>' +
      '<p class="vide version">' + t("Sans compte : ta progression reste sur cet appareil.") + '</p>';
    feuille(h, "reglages");
  }
  // Un réglage a changé : on l'applique tout de suite, et la feuille se met à jour sur place.
  function basculer(cle) {
    var r = reglages();
    changerReglage(cle, !r[cle]);
    appliquerReglages();
    if (cle === "bruitages" && !r.bruitages) son("juste");      // un aperçu de ce qu'on vient d'allumer
    if (cle === "vibrations" && !r.vibrations) vibrer("succes");
    feuilleReglages();
  }
  function choisirReglage(cle, valeur) {
    changerReglage(cle, valeur);
    if (cle === "langue") {
      localiser();
      chargerJour(jourAffiche); // même partie, textes dans la nouvelle langue
      rendre();
      if (reglages().rappel) programmerRappel(reglages().heure).catch(function () {}); // le texte de la notification aussi
      signal("Langue", { langue: valeur });
    }
    appliquerReglages();
  }
  function inviter() {
    signal("Invitation");
    partagerTexte(t("Je joue à Tchip : chaque jour, une expression de la francophonie à deviner, d'Abidjan à Montréal. T'es d'où ? Viens jouer avec moi 👉 {lien}", { lien: LIEN_JEU }), t("Inviter des amis"));
  }
  function feuilleAPropos() {
    var voix = EXPR.some(function (e) { return e.audio; });
    var credits = [
      t("Momo, la mascotte de Tchip."),
      t("Expressions : rassemblées à partir de dictionnaires, d'études et de propositions de joueurs."),
      voix ? t("Voix : de vraies personnes du pays, créditées sur chaque mot.") : "",
      t("Musique et bruitages : créés pour Tchip."),
      t("Drapeaux : flag-icons (licence MIT)."),
      t("Polices : Bricolage Grotesque et Figtree (licence SIL OFL).")
    ].filter(Boolean);
    feuille(enteteFeuille(t("À propos"), true) +
      '<div class="a-propos">' + WORDMARK + '<p>' + t("T'es d'où ?") + '</p></div>' +
      '<p>' + t("Le jeu des expressions de la francophonie : une à deviner chaque jour, et des centaines à apprendre avant de partir en voyage.") + '</p>' +
      '<dl class="infos">' +
      '<div><dt>' + t("Version") + '</dt><dd>' + esc(VERSION_APP) + '</dd></div>' +
      '<div><dt>' + t("Contenu") + '</dt><dd>' + t("{n} expressions, {p} pays", { n: EXPR.length, p: Object.keys(PAYS).length }) + '</dd></div>' +
      // l'adresse en clair : sans messagerie configurée (fréquent sur Android et sur ordinateur), le lien ne ferait rien
      '<div class="infos-large"><dt>' + t("Contact") + '</dt><dd class="contact"><span id="adresse-contact">' + ADRESSE_CONTACT + '</span>' +
      '<button class="btn-mini" data-act="copier-contact">' + t("Copier") + '</button></dd></div>' +
      '</dl>' +
      '<h3 class="groupe-titre">' + t("Crédits") + '</h3><ul class="credits">' + credits.map(function (c) { return '<li>' + c + '</li>'; }).join("") + '</ul>' +
      '<div class="actions"><button class="btn secondaire" data-act="inviter">' + ICONES.inviter + t("Inviter des amis") + '</button>' +
      '<a class="btn secondaire" href="mailto:' + ADRESSE_CONTACT + '">' + t("Signaler un problème") + '</a></div>', "a-propos");
  }
  // Copie l'adresse ; si le téléphone refuse, on la sélectionne pour une copie à la main.
  function copierContact() {
    function selectionner() {
      var el = document.getElementById("adresse-contact");
      if (!el || !window.getSelection) return;
      var r = document.createRange(); r.selectNodeContents(el);
      var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
      toast(t("Adresse sélectionnée : copie-la à la main"));
    }
    try {
      navigator.clipboard.writeText(ADRESSE_CONTACT).then(function () { toast(t("Adresse copiée !")); }, selectionner);
    } catch (e) { selectionner(); }
  }
  function feuilleConfidentialite() {
    feuille(enteteFeuille(t("Confidentialité"), true) + '<div class="texte-legal">' + t("Chargement…") + '</div>', "confidentialite");
    var zone = function () { return document.querySelector("#feuille .texte-legal"); };
    fetch(L === "en" ? "confidentialite-en.html" : "confidentialite.html").then(function (r) { return r.text(); }).then(function (html) {
      var main = new DOMParser().parseFromString(html, "text/html").querySelector("main");
      if (!main || !zone()) return;
      var titre = main.querySelector("h1"); if (titre) titre.remove();
      zone().innerHTML = main.innerHTML; // notre propre page, embarquée avec l'app
    }).catch(function () { if (zone()) zone().textContent = t("Page indisponible pour le moment."); });
  }
  function effacerDonnees() {
    if (!window.confirm(t("Effacer ta série, tes stats et tes parties sur cet appareil ? C'est définitif."))) return;
    var ln = plugin("LocalNotifications");
    if (ln) ln.cancel({ notifications: [{ id: ID_RAPPEL }] }).catch(function () {});
    clearTimeout(secoursEnAttente);
    try {
      Object.keys(localStorage).filter(function (k) { return k.indexOf("tchip:") === 0; })
        .forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}
    var prefs = plugin("Preferences"); // la copie de secours part aussi, sinon elle serait restaurée
    (prefs ? prefs.remove({ key: CLE_SECOURS }).catch(function () {}) : Promise.resolve())
      .then(function () { location.reload(); });
  }

  // Accueil, affiché une seule fois au premier lancement : 3 lignes, une par onglet, avec les mêmes icônes.
  function feuilleBienvenue() {
    var etapes = [
      ["jour", "p1", t("Chaque jour, une expression"), t("Devine ce qu'elle veut dire, puis de quel pays elle vient.")]
    ];
    if (AP) etapes.push(
      ["voyager", "p2", t("Voyager"), t("Choisis un pays et apprends ses mots. Joue autant que tu veux.")],
      ["carnet", "p3", t("Carnet"), t("Gagne un tampon pour chaque pays que tu apprends.")]
    );
    feuille('<header><h2>' + t("Bienvenue sur Tchip&nbsp;!") + '</h2>' + boutonFermer() + '</header>' +
      '<p class="intro-aide">' + t("Le jeu des expressions de la francophonie, de Dakar à Montréal.") + '</p>' +
      '<p class="momo-presente">' + mascotte("joie", false, monPays()) + '<span>' + t("Moi c'est Momo, je t'accompagne chaque jour&nbsp;!") + '</span></p>' +
      '<ol class="etapes-aide">' + etapes.map(function (x) {
        return '<li><span class="pastille ' + x[1] + '" aria-hidden="true">' + ICONES[x[0]] + '</span><div><b>' + x[2] + '</b><span>' + x[3] + '</span></div></li>';
      }).join("") + '</ol>' +
      segments("langue", L, [["fr", "Français", "fr"], ["en", "English", "en"]], t("Langue")) +
      '<button class="btn" data-act="demander-pays">' + t("C'est parti&nbsp;!") + '</button>' +
      '<p class="vide centre">' + t("Besoin d'aide plus tard ? Touche le <b>?</b> en haut de l'écran.") + '</p>', "bienvenue");
  }

  // ---------- Pays du joueur (facultatif, pour un peu de « chez toi ») ----------
  function monPays() { return lire("tchip:pays", null); }
  function demanderPays() {
    var h = '<header><h2>' + t("T'es d'où ?") + '</h2>' + boutonFermer() + '</header>' +
      '<p class="geo-sens" style="text-align:center">' + t("Choisis ton pays : on mettra un peu de chez toi en avant. C'est facultatif.") + '</p>';
    regions().forEach(function (reg) {
      h += '<div class="geo-groupe"><span class="geo-region">' + esc(reg.nom) + '</span><div class="geo-grille">';
      reg.codes.forEach(function (c) {
        h += '<button class="geo-opt' + (monPays() === c ? ' bon' : '') + '" data-monpays="' + esc(c) + '"' +
          ' aria-label="' + esc(paysInfo(c).nom) + '">' + drapeau(c, "moyen") + '</button>';
      });
      h += '</div></div>';
    });
    h += '<div class="actions"><button class="btn secondaire" data-act="passer-pays">' + t("Passer") + '</button></div>';
    feuille(h, "monpays");
  }
  function choisirMonPays(code) {
    ecrire("tchip:pays", code); ecrire("tchip:pays-demande", true);
    fermerFeuille(true);
    toast(t("C'est noté : on mettra {pays} en avant 🏠", { pays: paysInfo(code).nom }));
    if (onglet === "voyager" && !paysOuvert && !serie) rendre();
  }

  // Aide complète (bouton « ? », ou « Règles du jeu » dans les réglages) : courte, une partie par onglet.
  function feuilleAide(depuisReglages) {
    var h = enteteFeuille(t("Comment jouer"), depuisReglages) +
      '<section class="aide-bloc"><h3><span class="pastille p1" aria-hidden="true">' + ICONES.jour + '</span>' + t("Aujourd'hui") + '</h3><ul>' +
      [t("Une nouvelle expression chaque jour, à minuit. Tu commences au jour 1 et tu avances un jour après l'autre."),
        t("Trouve ce qu'elle veut dire. Tu as <b>2 essais</b> : du premier coup, <b>3 points</b> ; au deuxième, <b>1 point</b>."),
        t("Si tu te trompes, un <b>indice</b> apparaît."),
        t("Bonus : trouve le pays. <b>+1 point</b>."),
        t("Partage ton score : la réponse reste secrète. Joue chaque jour pour faire monter ta série 🔥."),
        t("Un jour manqué ? Un <b>gel 🛡️</b> (gagné tous les 5 jours) protège ta série."),
        t("Après ta partie, tente le mini-jeu <b>« Devine le pays »</b> : retrouve le pays d'une expression mystère, avec des indices.")
      ].map(function (x) { return '<li>' + x + '</li>'; }).join("") +
      '</ul></section>';
    if (AP) h +=
      '<section class="aide-bloc"><h3><span class="pastille p2" aria-hidden="true">' + ICONES.voyager + '</span>' + t("Voyager") + '</h3><ul>' +
      '<li>' + t("Choisis un pays et joue des séries de 8 mots, autant que tu veux.") + '</li>' +
      '<li>' + t("Dans le lexique, touche un mot pour voir ce qu'il veut dire.") + '</li>' +
      '</ul></section>' +
      '<section class="aide-bloc"><h3><span class="pastille p3" aria-hidden="true">' + ICONES.carnet + '</span>' + t("Carnet") + '</h3><ul>' +
      '<li>' + t("Un mot est <b>maîtrisé</b> quand tu l'as trouvé 3 fois : la première fois, le lendemain, puis 3 jours après.") + '</li>' +
      '<li>' + t("Les mots à revoir t'attendent ici. Le chiffre rouge te dit combien.") + '</li>' +
      '<li>' + t("Maîtrise les mots d'un pays pour gagner ses tampons :") + '</li>' +
      '</ul><div class="paliers-aide">' + AP.SEUILS.slice(1).map(function (s, i) {
        return '<span class="rang rang-' + (i + 1) + '">' + t("{pct} %", { pct: Math.round(s * 100) }) + '</span><span>' + nomRang(i + 1) + '</span>';
      }).join("") + '</div></section>';
    feuille(h, "aide");
  }

  function feuilleStats() {
    var s = stats();
    var max = Math.max.apply(null, s.distrib.concat([1]));
    var pct = s.joues ? Math.round((s.trouves / s.joues) * 100) : 0;
    var auj = (s.dernier === jourReel) ? lire(cleJour(jourReel), null) : null;
    var scoreAuj = auj ? score(auj, puzzle(jourReel).e) : -1;
    var lignes = "";
    for (var i = 4; i >= 0; i--) {
      var w = Math.max(8, Math.round((s.distrib[i] / max) * 100));
      lignes += '<div class="distrib-ligne"><span>' + i + '/4</span><div class="barre' + (i === scoreAuj ? ' actuelle' : '') + '" style="width:' + w + '%">' + s.distrib[i] + '</div></div>';
    }
    feuille('<header><h2>' + t("Mes stats") + '</h2>' + boutonFermer() + '</header>' +
      '<div class="stats-grid">' +
      '<div class="stat"><b>' + s.joues + '</b><span>' + t("Parties") + '</span></div>' +
      '<div class="stat"><b>' + pct + '%</b><span>' + t("Sens trouvés") + '</span></div>' +
      '<div class="stat"><b>' + serieActuelle() + '</b><span>' + t("Série") + '</span></div>' +
      '<div class="stat"><b>' + s.meilleure + '</b><span>' + t("Record") + '</span></div>' +
      '</div>' +
      '<p class="stats-gels">🛡️ ' + ((s.gels || 0)
        ? t("Gels de série : {n} — un gel protège un jour manqué.", { n: s.gels })
        : t("Pas de gel pour l'instant — enchaîne 5 jours de suite pour en gagner un.")) + '</p>' +
      '<h3 style="margin:0;font-family:var(--f-display);font-size:20px">' + t("Répartition des scores") + '</h3>' +
      '<div class="distrib">' + lignes + '</div>' +
      (s.joues === 0 ? '<p class="vide">' + t("Joue ton premier tchip pour remplir tes stats.") + '</p>' : ''));
  }

  function feuilleArchives() {
    var items = "";
    for (var n = jourReel; n >= Math.max(1, jourReel - 59); n--) {
      var st = lire(cleJour(n), null);
      var label = n === jourReel ? t("Aujourd'hui") : esc(dateDuNumero(n));
      var etatTxt = st && st.fini ? score(st, puzzle(n).e) + "/4" : (st ? t("En cours") : t("À jouer"));
      items += '<li><button data-jour="' + n + '"><span>#' + n + ' · ' + label + '</span><span class="etat">' + etatTxt + '</span></button></li>';
    }
    feuille('<header><h2>' + t("Jours précédents") + '</h2>' + boutonFermer() + '</header>' +
      '<p class="vide">' + t("Rattrape les tchips que tu as ratés. Ils ne comptent pas dans ta série.") + '</p>' +
      '<ul class="archives">' + items + '</ul>' +
      (jourReel === 1 ? '<p class="vide">' + t("C'est le premier jour de Tchip : les archives se rempliront dès demain.") + '</p>' : ''));
  }

  // ---------- Événements ----------
  document.addEventListener("click", function (ev) {
    if (ev.target.closest(".mascotte")) { animerMascotte("joie"); momoDit(); return; } // Momo saute et dit un mot
    var b = ev.target.closest("button");
    if (!b || b.disabled) return;
    if (b.hasAttribute("data-sens")) return choisirSens(+b.getAttribute("data-sens"));
    if (b.hasAttribute("data-pays")) return choisirPays(+b.getAttribute("data-pays"));
    if (b.hasAttribute("data-jour")) { fermerFeuille(); onglet = "jour"; chargerJour(+b.getAttribute("data-jour")); entree = "place"; rendre(); window.scrollTo(0, 0); return; }
    if (b.hasAttribute("data-onglet")) { son("clic"); return allerA(b.getAttribute("data-onglet")); }
    if (b.hasAttribute("data-voyage")) return allerA("voyager", b.getAttribute("data-voyage"));
    if (b.hasAttribute("data-mot")) return feuilleMot(EXPR[+b.getAttribute("data-mot")]);
    if (b.hasAttribute("data-geo")) return devinerPays(b.getAttribute("data-geo"));
    if (b.hasAttribute("data-monpays")) return choisirMonPays(b.getAttribute("data-monpays"));
    if (b.hasAttribute("data-rep")) return repondre(+b.getAttribute("data-rep"));
    if (b.hasAttribute("data-culrep")) return repondreCulture(+b.getAttribute("data-culrep"));
    if (b.hasAttribute("data-son")) return jouerSon(EXPR[+b.getAttribute("data-son")]);
    switch (b.getAttribute("data-act")) {
      case "retour-voyager": return allerA("voyager");
      case "serie-pays": return lancerSerie(exprDuPays(paysOuvert), { onglet: "voyager", code: paysOuvert, source: "pays" });
      case "culture": return lancerCulture(paysOuvert);
      case "suivant-culture": return suivantCulture();
      case "quitter-culture": return quitterCulture();
      case "tchip-plus": signal("TchipPlus.vu", { depuis: b.getAttribute("data-depuis") || "reglages" }); return feuilleTchipPlus();
      case "plus-interet": return noterInteretPlus();
      case "plus-pass": return choisirPass(b.getAttribute("data-pass"));
      case "plus-payer": return acheterPass(b.getAttribute("data-pass"), b.getAttribute("data-methode"));
      case "copier-code-plus": return copierCodePlus();
      case "partager-code-plus": return partagerCodePlus();
      case "compte": return feuilleCompte();
      case "compte-mode": return changerModeCompte(b.getAttribute("data-mode"));
      case "compte-deconnexion": return deconnecterCompte();
      case "reviser": return lancerSerie(aRevoir(), { onglet: onglet, code: paysOuvert, source: "revision" });
      case "suivant": return suivant();
      case "quitter-serie": return quitterSerie();
      case "rejouer-serie": return rejouerSerie();
      case "partager-passeport": signal("Passeport.partage"); return partagerTexte(textePasseport(), t("Partager mon passeport"));
      case "proposer": return feuilleProposer(b.getAttribute("data-code"));
      case "ajouter-sens":
        lireFormulaire();
        if (brouillon.sens.length < SENS_MAX) brouillon.sens.push({ sens: "", ou: "" });
        ecrire("tchip:brouillon", brouillon);
        feuilleProposer();
        var dernier = document.getElementById("p-sens-" + (brouillon.sens.length - 1));
        if (dernier) dernier.focus();
        return;
      case "retirer-sens":
        lireFormulaire();
        brouillon.sens.splice(+b.getAttribute("data-index"), 1);
        ecrire("tchip:brouillon", brouillon);
        return feuilleProposer();
      case "nouvelle-proposition":
        brouillon = brouillonVide();
        ecrire("tchip:brouillon", brouillon);
        return feuilleProposer();
      case "aide": return feuilleAide();
      case "stats": return feuilleStats();
      case "archives": return feuilleArchives();
      case "fermer": return fermerFeuille(true);
      case "copier-partage": return copierSecours();
      case "copier-contact": return copierContact();
      case "devine-pays": return feuilleDevinePays();
      case "demander-pays": fermerFeuille(); return demanderPays();
      case "passer-pays": ecrire("tchip:pays-demande", true); return fermerFeuille(true);
      case "partager-geo": return partagerTexte(texteGeo(jourReel, etatGeo(jourReel)), t("Devine le pays"));
      case "defier": return defierAmi();
      case "partager": return partager();
      case "aujourdhui": onglet = "jour"; chargerJour(jourReel); entree = "place"; rendre(); window.scrollTo(0, 0); return;
      case "reglages": return feuilleReglages();
      case "musique": case "bruitages": case "vibrations": case "animations": return basculer(b.getAttribute("data-act"));
      case "choix":
        choisirReglage(b.getAttribute("data-reglage"), b.getAttribute("data-valeur"));
        return feuilleOuverte("bienvenue") ? feuilleBienvenue() : feuilleReglages();
      case "regles": return feuilleAide(true);
      case "inviter": return inviter();
      case "a-propos": return feuilleAPropos();
      case "confidentialite": return feuilleConfidentialite();
      case "effacer": return effacerDonnees();
      case "rappel":
        if (reglages().rappel) { desactiverRappel(); feuilleReglages(); return; }
        b.disabled = true;
        return activerRappel(reglages().heure).then(function () { if (feuilleOuverte("reglages")) feuilleReglages(); });
      case "proposer-rappel":
        ecrire("tchip:rappel-propose", true);
        b.disabled = true;
        return activerRappel(reglages().heure).then(function () { if (etat.fini) rendre(); });
      case "stats-anonymes":
        changerReglage("statsAnonymes", !reglages().statsAnonymes);
        return feuilleReglages();
    }
  });
  document.addEventListener("change", function (ev) {
    if (ev.target.getAttribute("data-reglage") !== "heure") return;
    var heure = +ev.target.value;
    changerReglage("heure", heure);
    programmerRappel(heure).then(function () { toast(t("Rappel déplacé à {h} h", { h: heure })); }).catch(function () {});
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Escape") return;
    if (feuilleOuverte()) fermerFeuille(true);
    else if (serie) quitterSerie();
  });

  // Retour dans l'app (après une notification, ou le lendemain) : nouveau jour → nouveau tchip.
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible") return;
    if (numeroDuJour() !== jourReel) { location.reload(); return; }
    rafraichirContenu();
    appliquerPlus();   // l'abonnement a pu se terminer pendant que l'app dormait
    rafraichirPlus();
    rafraichirCompte();
  });

  // Lien d'activation ouvert dans l'app (tchip://activer?code=…) : Tchip+ s'active sans rien saisir.
  function codeDansAdresse(adresse) {
    var m = /[?&](?:activer|code)=([A-Za-z0-9-]{12,24})/.exec(adresse || "");
    return m ? normaliserCode(decodeURIComponent(m[1])) : "";
  }
  if (pluginApp()) pluginApp().addListener("appUrlOpen", function (ev) {
    var c = codeDansAdresse(ev && ev.url);
    if (c && activationPermise()) activerCode(c);
  });
  function pluginApp() { return plugin("App"); }

  // Bouton retour Android : feuille ouverte → série → page pays → onglet du jour → archive → arrière-plan.
  var appNatif = plugin("App");
  if (appNatif && Cap.getPlatform() === "android") {
    appNatif.addListener("backButton", function () {
      if (feuilleOuverte()) fermerFeuille(true);
      else if (serie) quitterSerie();
      else if (culture) quitterCulture();
      else if (onglet === "voyager" && paysOuvert) allerA("voyager");
      else if (onglet !== "jour") allerA("jour");
      else if (jourAffiche !== jourReel) { chargerJour(jourReel); rendre(); window.scrollTo(0, 0); }
      else appNatif.minimizeApp();
    });
  }

  function enregistrerServiceWorker() {
    if (estNatif() || !("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return;
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }

  // ---------- Démarrage ----------
  verifierDonnees();
  localiser();
  appliquerReglages();
  appliquerPlus();
  appliquerContenu(lire("tchip:contenu", null)); // expressions reçues lors d'une visite précédente
  // En local seulement : ?jour=N pour tester n'importe quel jour
  var apercu = null;
  try {
    var local = location.protocol === "file:" || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    var q = new URLSearchParams(location.search).get("jour");
    if (local && !estNatif() && q && +q >= 1) apercu = Math.floor(+q);
    // En local aussi : ?api=http://127.0.0.1:8787 pour essayer le Worker de api/ (npm run dev), avec la clé de test de Turnstile
    var api = new URLSearchParams(location.search).get("api");
    if (local && !estNatif() && api && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(api)) {
      API_TCHIP = api;
      COMPTE_OUVERT = true; // le Worker local simule les e-mails
      API_PROPOSITIONS = api + "/propositions";
      TURNSTILE_CLE = "1x00000000000000000000AA";
    }
  } catch (e) {}
  chargerJour(apercu || jourReel);
  entree = "place";
  rendre();
  var premiereFois = !lire("tchip:vu-aide", false);
  if (premiereFois) { ecrire("tchip:vu-aide", true); feuilleBienvenue(); }
  else momoBonjour(); // au retour, Momo fait un petit coucou ; au tout premier lancement, la bienvenue s'en charge
  enregistrerServiceWorker();
  restaurerSecours();
  verifierRappel();
  rafraichirContenu();
  // Tchip+ : retour de la page de paiement (?plus=retour), ou lien d'activation ouvert sur le site (?activer=CODE).
  // Compte : lien reçu par e-mail (?verifier=… pour activer, ?reinitialiser=… pour un nouveau mot de passe).
  (function () {
    var adresse = location.search, code = codeDansAdresse(adresse), retour = /[?&]plus=retour\b/.test(adresse);
    var echec = /[?&]plus=echec\b/.test(adresse), lienCompte = lienCompteDansAdresse(adresse);
    if (code || retour || echec || lienCompte) { // ces jetons n'ont rien à faire dans l'historique ni dans un partage
      try { history.replaceState(null, "", location.pathname + location.search.replace(/[?&](activer|code|plus|verifier|reinitialiser)=[^&]*/g, "").replace(/^&/, "?") + location.hash); } catch (e) {}
    }
    if (code && activationPermise()) activerCode(code);
    else if (retour) { toast(t("Paiement reçu ? On active ton Tchip+…")); attendrePaiement(0); }
    else if (echec) { ecrire("tchip:plus-commande", null); toast(t("Le paiement n'a pas abouti : rien n'a été prélevé. Tu peux réessayer.")); }
    else rafraichirPlus();
    if (lienCompte) ouvrirLienCompte(lienCompte);
    else rafraichirCompte();
  })();
  signal("Ouverture");

  // Exposé pour les tests
  window.TCHIP = { numeroDuJour: numeroDuJour, puzzle: puzzle, verifierDonnees: verifierDonnees, score: function (st, e) { return score(st, e || P.e); },
    mascotte: mascotte };
})();

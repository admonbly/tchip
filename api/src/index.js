/* Tchip — API des propositions (Cloudflare Worker + D1).
 *
 * api.tchip.app   POST /propositions : un joueur envoie une expression (et, s'il veut, sa voix).
 *                 Protections : origines autorisées, Turnstile (anti-robot), champ piège, limites par appareil
 *                 (IPv4, ou /64 en IPv6) et quota global compté après l'anti-robot, tout revérifié côté serveur
 *                 (regles.js), taille maximale. Aucune donnée lue en retour.
 * admin.tchip.app page de tri, réservée à l'admin : Cloudflare Access filtre en amont, et le Worker revérifie
 *                 le jeton d'Access (signature, audience, expiration) avant de répondre.
 * Tous les jours  purge : refus de plus de 90 jours, compteurs anti-abus de plus de 2 jours.
 *
 * En local (npm run dev, avec DEV=1 dans .dev.vars), l'admin est servi sous /admin sans Access.
 */
import { verifierProposition, verifierVoix, brouillonEntree, LIMITES, STATUTS } from "./regles.js";
import { PAGE_ADMIN, SCRIPT_ADMIN } from "./admin.js";
import { nouveauCode, normaliserCode, lireOffres, verifierCommande, appareilValide, nouvelleFin, paiementConforme, MAX_APPAREILS } from "./plus.js";
import { fournisseur } from "./paiement.js";
import { pseudoValide, emailValide, motDePasseValide, jetonLien, FORMAT_JETON, hacherMotDePasse, verifierMotDePasse, LIMITES_COMPTE } from "./compte.js";
import { fournisseurEmail, messageCompte } from "./email.js";

const JOUR = 86400000;

export default {
  async fetch(requete, env, ctx) {
    const url = new URL(requete.url);
    const dev = env.DEV === "1";
    try {
      if (dev && url.pathname === "/admin") return Response.redirect(url.origin + "/admin/", 302);
      const admin = url.hostname.startsWith("admin.") || (dev && url.pathname.startsWith("/admin"));
      if (admin) return await routeAdmin(requete, env, dev ? url.pathname.replace(/^\/admin/, "") || "/" : url.pathname);
      if (url.pathname.startsWith("/plus/")) return await routePlus(requete, env, url);
      if (url.pathname.startsWith("/compte/")) return await routeCompte(requete, env, url);
      if (url.pathname === "/propositions") {
        // Nettoyage intégré (pas de cron) : de temps en temps, après avoir répondu, on efface ce qui est trop vieux.
        if (ctx && ctx.waitUntil && Math.random() < 0.05) ctx.waitUntil(purger(env));
        return await routePublique(requete, env);
      }
      return texte("Tchip API", 200);
    } catch (e) {
      console.error(e && e.stack || e);
      return json({ erreur: "serveur" }, 500);
    }
  },

  // Appelé aussi par un cron si on en remet un dans wrangler.toml ; sinon, déclenché depuis fetch.
  async scheduled(evt, env) { await purger(env); }
};

// Efface les refus de plus de 90 jours (promesse de la page de confidentialité) et les compteurs anti-abus de plus de 2 jours.
async function purger(env) {
  const seuil = Date.now() - 90 * JOUR;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM voix WHERE proposition IN (SELECT id FROM propositions WHERE statut = 'refusee' AND maj < ?)").bind(seuil),
    env.DB.prepare("DELETE FROM propositions WHERE statut = 'refusee' AND maj < ?").bind(seuil),
    env.DB.prepare("DELETE FROM limites WHERE cree < ?").bind(Date.now() - 2 * JOUR),
    // Tchip+ : les commandes jamais payées partent au bout de 30 jours (les payées restent, pour la comptabilité).
    env.DB.prepare("DELETE FROM plus_commandes WHERE statut != 'payee' AND cree < ?").bind(Date.now() - 30 * JOUR),
    // Comptes : inscriptions jamais activées (2 jours), liens expirés, sessions inactives depuis 1 an.
    env.DB.prepare("DELETE FROM comptes WHERE verifie = 0 AND cree < ?").bind(Date.now() - 2 * JOUR),
    env.DB.prepare("DELETE FROM comptes_liens WHERE expire < ?").bind(Date.now()),
    env.DB.prepare("DELETE FROM sessions WHERE vu < ?").bind(Date.now() - 365 * JOUR)
  ]);
}

// ---------- Réponses ----------
function json(corps, statut, entetes) {
  return new Response(JSON.stringify(corps), { status: statut || 200, headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, entetes || {}) });
}
function texte(t, statut) { return new Response(t, { status: statut, headers: { "Content-Type": "text/plain; charset=utf-8" } }); }

// ---------- Public : recevoir une proposition ----------
function enteteCors(requete, env) {
  const origine = requete.headers.get("Origin") || "";
  const autorisees = String(env.ORIGINES || "").split(",").map((s) => s.trim()).filter(Boolean);
  const dev = env.DEV === "1" && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origine);
  if (autorisees.indexOf(origine) === -1 && !dev) return null;
  return { "Access-Control-Allow-Origin": origine, "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", "Vary": "Origin" };
}

// ---------- Tchip+ : pass, paiement, codes d'activation ----------
// /plus/offres (GET)        les pass en vente (vide tant qu'aucun fournisseur de paiement n'est branché)
// /plus/commande (POST)     { pass, appareil, langue } → { url, ref } : la page de paiement du fournisseur
// /plus/notification (POST) le fournisseur confirme un paiement (serveur à serveur, authentifié par lui)
// /plus/etat (POST)         { appareil } → { fin, code } si l'appareil a un Tchip+ (sinon 404)
// /plus/activer (POST)      { code, appareil } → { fin, code } : rattache l'appareil au code (3 au plus)
async function routePlus(requete, env, url) {
  const chemin = url.pathname, f = fournisseur(env);

  // Serveur à serveur : pas d'origine de navigateur ; la preuve vient du fournisseur (signature).
  if (chemin === "/plus/notification") {
    if (requete.method === "GET") return json({ ok: true, endpoint: "tchip-plus" }, 200); // test de l'URL depuis le Dashboard du fournisseur
    if (requete.method !== "POST" || !f) return json({ erreur: "introuvable" }, 404);
    const notif = await f.lireNotification(requete, env);
    if (!notif) return json({ erreur: "preuve" }, 401);
    if (notif.ignorer) return json({ ok: true }, 200); // accusé de réception, sinon le fournisseur réessaie
    if (!notif.ref) return json({ erreur: "preuve" }, 400);
    await confirmerPaiement(env, notif);
    return json({ ok: true }, 200);
  }
  // En local seulement : une fausse page de paiement, pour essayer tout le parcours.
  if (chemin.startsWith("/plus/simulation") && env.DEV === "1" && env.PAIEMENT === "simulation") return simulation(requete, env, url);

  const cors = enteteCors(requete, env);
  if (!cors) return json({ erreur: "origine" }, 403);
  if (requete.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

  if (chemin === "/plus/offres" && requete.method === "GET") {
    return json({ offres: f ? lireOffres(env.PLUS_OFFRES) : [], methodes: f ? f.methodes : [] }, 200, cors);
  }
  if (requete.method !== "POST") return json({ erreur: "methode" }, 405, cors);
  if (+(requete.headers.get("Content-Length") || 0) > 2048) return json({ erreur: "trop lourd" }, 413, cors);
  const corps = await requete.json().catch(() => null);
  if (!corps || typeof corps !== "object") return json({ erreur: "format" }, 400, cors);

  // Anti-abus : par appareil réseau (IPv4, ou /64 en IPv6) et par heure.
  const ip = requete.headers.get("CF-Connecting-IP") || "local";
  const empreinteIp = await sha256(prefixeIp(ip) + "|" + new Date().toISOString().slice(0, 13) + "|" + (env.SEL || ""));
  if ((await compter(env, "p:" + empreinteIp)) > 30) return json({ erreur: "limite" }, 429, cors);

  if (chemin === "/plus/commande") {
    if (!f) return json({ erreur: "ferme" }, 503, cors);
    const c = verifierCommande(corps, lireOffres(env.PLUS_OFFRES), f.methodes);
    if (!c.ok) return json({ erreur: c.erreur }, 400, cors);
    const commande = { ref: crypto.randomUUID(), offre: c.offre, methode: c.methode, langue: c.langue };
    await env.DB.prepare("INSERT INTO plus_commandes (ref, appareil, pass, jours, montant, devise, statut, cree) VALUES (?, ?, ?, ?, ?, ?, 'attente', ?)")
      .bind(commande.ref, await empreinteAppareil(c.appareil, env), c.offre.id, c.offre.jours, c.offre.prix, c.offre.devise, Date.now()).run();
    let paiement;
    try { paiement = await f.creer(commande, env, url.origin); }
    catch (e) {
      console.error(e && e.message || e);
      await env.DB.prepare("UPDATE plus_commandes SET statut = 'echec' WHERE ref = ?").bind(commande.ref).run();
      return json({ erreur: "fournisseur" }, 502, cors);
    }
    return json({ url: paiement.url, ref: commande.ref }, 200, cors);
  }

  if (!appareilValide(corps.appareil)) return json({ erreur: "appareil" }, 400, cors);
  const appareil = await empreinteAppareil(corps.appareil, env);

  if (chemin === "/plus/etat") {
    const d = await env.DB.prepare("SELECT c.code, c.fin FROM plus_appareils a JOIN plus_codes c ON c.code = a.code WHERE a.appareil = ?").bind(appareil).first();
    return d ? json({ fin: d.fin, code: d.code }, 200, cors) : json({ erreur: "aucun" }, 404, cors);
  }
  if (chemin === "/plus/activer") {
    // Essais de codes : 10 par heure et par appareil réseau (60 bits de hasard : les deviner est hors de portée).
    if ((await compter(env, "a:" + empreinteIp)) > 10) return json({ erreur: "limite" }, 429, cors);
    const code = normaliserCode(corps.code);
    const d = code && await env.DB.prepare("SELECT code, fin FROM plus_codes WHERE code = ?").bind(code).first();
    if (!d) return json({ erreur: "inconnu" }, 404, cors);
    if (d.fin <= Date.now()) return json({ erreur: "fini" }, 410, cors);
    const deja = await env.DB.prepare("SELECT code FROM plus_appareils WHERE appareil = ?").bind(appareil).first();
    if (!deja || deja.code !== code) {
      const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM plus_appareils WHERE code = ?").bind(code).first();
      if (n && n.n >= MAX_APPAREILS) return json({ erreur: "plein" }, 409, cors);
      await env.DB.prepare("INSERT INTO plus_appareils (appareil, code, maj) VALUES (?, ?, ?) ON CONFLICT(appareil) DO UPDATE SET code = excluded.code, maj = excluded.maj")
        .bind(appareil, code, Date.now()).run();
    }
    return json({ fin: d.fin, code: d.code }, 200, cors);
  }
  return json({ erreur: "introuvable" }, 404, cors);
}

// Paiement confirmé : crée le code (ou prolonge celui de l'appareil), rattache l'appareil. Rejouer la même
// confirmation ne fait rien de plus (le fournisseur peut l'envoyer plusieurs fois).
async function confirmerPaiement(env, notif) {
  const cmd = await env.DB.prepare("SELECT * FROM plus_commandes WHERE ref = ?").bind(String(notif.ref)).first();
  if (!cmd || cmd.statut === "payee") return;
  if (!paiementConforme(cmd, notif)) {
    await env.DB.prepare("UPDATE plus_commandes SET statut = 'echec' WHERE ref = ? AND statut = 'attente'").bind(cmd.ref).run();
    return;
  }
  const maintenant = Date.now();
  const lien = await env.DB.prepare("SELECT c.code, c.fin FROM plus_appareils a JOIN plus_codes c ON c.code = a.code WHERE a.appareil = ?").bind(cmd.appareil).first();
  let code = lien && lien.code, ordres = [];
  if (code) {
    ordres.push(env.DB.prepare("UPDATE plus_codes SET fin = ? WHERE code = ?").bind(nouvelleFin(lien.fin, maintenant, cmd.jours), code));
  } else {
    for (let essai = 0; essai < 5 && !code; essai++) {
      const c = nouveauCode(crypto.getRandomValues(new Uint8Array(12)));
      if (!(await env.DB.prepare("SELECT 1 FROM plus_codes WHERE code = ?").bind(c).first())) code = c;
    }
    if (!code) throw new Error("impossible de créer un code unique");
    ordres.push(env.DB.prepare("INSERT INTO plus_codes (code, fin, cree, commande) VALUES (?, ?, ?, ?)").bind(code, nouvelleFin(0, maintenant, cmd.jours), maintenant, cmd.ref));
    ordres.push(env.DB.prepare("INSERT INTO plus_appareils (appareil, code, maj) VALUES (?, ?, ?) ON CONFLICT(appareil) DO UPDATE SET code = excluded.code, maj = excluded.maj")
      .bind(cmd.appareil, code, maintenant));
  }
  ordres.push(env.DB.prepare("UPDATE plus_commandes SET statut = 'payee', payee = ?, code = ? WHERE ref = ?").bind(maintenant, code, cmd.ref));
  await env.DB.batch(ordres);
}

// ---------- Compte (facultatif) : pseudo, e-mail activé par un lien, mot de passe ----------
// Tout en POST JSON. Le jeton de session voyage dans le corps (jamais dans l'adresse).
// /compte/inscription   { pseudo, email, motDePasse, turnstile, langue } → e-mail d'activation envoyé
// /compte/verifier      { lien, appareil }                               → { jeton, pseudo, fin?, code? } (compte activé)
// /compte/connexion     { email, motDePasse, appareil }                  → { jeton, pseudo, fin?, code? }
// /compte/oubli         { email, turnstile, langue }                     → e-mail envoyé si le compte existe (réponse identique sinon)
// /compte/reinitialiser { lien, motDePasse, appareil }                   → nouveau mot de passe, autres sessions fermées
// /compte/moi           { jeton, appareil }                              → { pseudo, fin?, code? }
// /compte/deconnexion   { jeton }
// /compte/supprimer     { jeton, motDePasse }                            → compte, sessions et liens effacés
async function routeCompte(requete, env, url) {
  const cors = enteteCors(requete, env);
  if (!cors) return json({ erreur: "origine" }, 403);
  if (requete.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (requete.method !== "POST") return json({ erreur: "methode" }, 405, cors);
  if (+(requete.headers.get("Content-Length") || 0) > 4096) return json({ erreur: "trop lourd" }, 413, cors);
  const c = await requete.json().catch(() => null);
  if (!c || typeof c !== "object") return json({ erreur: "format" }, 400, cors);
  const chemin = url.pathname, maintenant = Date.now();
  const ip = requete.headers.get("CF-Connecting-IP") || "local";
  const heureIp = await sha256(prefixeIp(ip) + "|" + new Date().toISOString().slice(0, 13) + "|" + (env.SEL || ""));
  const reponse = (corps, statut) => json(corps, statut || 200, cors);

  // Envoie un lien par e-mail (activation ou nouveau mot de passe), avec les protections contre l'abus d'envoi.
  async function envoyerLien(compte, email, but) {
    const f = fournisseurEmail(env);
    if (!f) return { erreur: "email", statut: 503 };
    if (!(await turnstileValide(c.turnstile, ip, env))) return { erreur: "robot", statut: 403 };
    const jour = new Date().toISOString().slice(0, 10);
    if ((await compter(env, "mail-ip:" + heureIp)) > LIMITES_COMPTE.mailsParAppareilReseauParHeure ||
        (await compter(env, "mail-adr:" + compte.email + ":" + jour)) > LIMITES_COMPTE.mailsParAdresseParJour ||
        (await compter(env, "mail-total:" + jour)) > (Number(env.EMAIL_MAX_JOUR) || 300)) return { erreur: "limite", statut: 429 };
    const jeton = jetonLien(crypto.getRandomValues(new Uint8Array(32)));
    await env.DB.batch([
      env.DB.prepare("DELETE FROM comptes_liens WHERE compte = ? AND but = ?").bind(compte.id, but), // un seul lien valable à la fois
      env.DB.prepare("INSERT INTO comptes_liens (jeton, compte, but, expire) VALUES (?, ?, ?, ?)")
        .bind(await sha256("lien|" + jeton), compte.id, but, maintenant + LIMITES_COMPTE.lienHeures * 3600000)
    ]);
    const base = env.LIENS_URL || "https://tchip.app/";
    const lien = base + (base.indexOf("?") === -1 ? "?" : "&") + (but === "activation" ? "verifier=" : "reinitialiser=") + jeton;
    const m = messageCompte(but, lien, compte.pseudo, c.langue === "en" ? "en" : "fr");
    await f.envoyer({ a: email, sujet: m.sujet, texte: m.texte, html: m.html }, env);
    return env.DEV === "1" && env.EMAIL === "simulation" ? { dev: lien } : {}; // en local seulement : le lien revient à l'app
  }
  // Un lien reçu par e-mail : valable 24 heures, pour un seul usage.
  async function compteDuLien(but) {
    if (!FORMAT_JETON.test(String(c.lien || ""))) return null;
    const empreinte = await sha256("lien|" + c.lien);
    const l = await env.DB.prepare("SELECT l.expire, k.* FROM comptes_liens l JOIN comptes k ON k.id = l.compte WHERE l.jeton = ? AND l.but = ?").bind(empreinte, but).first();
    if (!l || l.expire < maintenant) return null;
    await env.DB.prepare("DELETE FROM comptes_liens WHERE jeton = ?").bind(empreinte).run();
    return l;
  }
  // Ouvre une session, et relie Tchip+ entre l'appareil et le compte.
  async function ouvrirSession(compte) {
    const jeton = jetonLien(crypto.getRandomValues(new Uint8Array(32)));
    await env.DB.prepare("INSERT INTO sessions (jeton, compte, cree, vu) VALUES (?, ?, ?, ?)").bind(await sha256("session|" + jeton), compte.id, maintenant, maintenant).run();
    return Object.assign({ jeton, pseudo: compte.pseudo }, await relierPlus(compte));
  }
  // L'appareil a un Tchip+ et le compte non : le compte le garde. Le compte en a un : l'appareil en profite.
  async function relierPlus(compte) {
    if (!appareilValide(c.appareil)) return {};
    const appareil = await empreinteAppareil(c.appareil, env);
    const lien = await env.DB.prepare("SELECT code FROM plus_appareils WHERE appareil = ?").bind(appareil).first();
    let code = compte.code;
    if (!code && lien) {
      code = lien.code;
      await env.DB.prepare("UPDATE comptes SET code = ?, maj = ? WHERE id = ?").bind(code, maintenant, compte.id).run();
    }
    if (!code) return {};
    const d = await env.DB.prepare("SELECT code, fin FROM plus_codes WHERE code = ?").bind(code).first();
    if (!d) return {};
    if (!lien || lien.code !== code) {
      // connecté : la personne est bien la propriétaire ; si 3 appareils sont déjà reliés, le plus ancien laisse sa place
      const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM plus_appareils WHERE code = ?").bind(code).first();
      if (n && n.n >= MAX_APPAREILS) {
        await env.DB.prepare("DELETE FROM plus_appareils WHERE appareil = (SELECT appareil FROM plus_appareils WHERE code = ? ORDER BY maj ASC LIMIT 1)").bind(code).run();
      }
      await env.DB.prepare("INSERT INTO plus_appareils (appareil, code, maj) VALUES (?, ?, ?) ON CONFLICT(appareil) DO UPDATE SET code = excluded.code, maj = excluded.maj")
        .bind(appareil, code, maintenant).run();
    }
    return { fin: d.fin, code: d.code };
  }
  async function compteDeSession() {
    if (!FORMAT_JETON.test(String(c.jeton || ""))) return null;
    const s = await env.DB.prepare("SELECT s.jeton, k.* FROM sessions s JOIN comptes k ON k.id = s.compte WHERE s.jeton = ?").bind(await sha256("session|" + c.jeton)).first();
    if (!s || s.vu < maintenant - LIMITES_COMPTE.sessionJours * 86400000) return null;
    await env.DB.prepare("UPDATE sessions SET vu = ? WHERE jeton = ?").bind(maintenant, s.jeton).run();
    return s;
  }

  // ----- Avec une session -----
  if (chemin === "/compte/moi" || chemin === "/compte/deconnexion" || chemin === "/compte/supprimer") {
    const compte = await compteDeSession();
    if (!compte) return reponse({ erreur: "session" }, 401);
    if (chemin === "/compte/moi") return reponse(Object.assign({ pseudo: compte.pseudo }, await relierPlus(compte)));
    if (chemin === "/compte/deconnexion") {
      await env.DB.prepare("DELETE FROM sessions WHERE jeton = ?").bind(compte.jeton).run();
      return reponse({ ok: true });
    }
    if (!(await verifierMotDePasse(c.motDePasse, compte.mot_de_passe))) return reponse({ erreur: "mot de passe" }, 403);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE compte = ?").bind(compte.id),
      env.DB.prepare("DELETE FROM comptes_liens WHERE compte = ?").bind(compte.id),
      env.DB.prepare("DELETE FROM comptes WHERE id = ?").bind(compte.id)
    ]);
    return reponse({ ok: true }); // le Tchip+ déjà acheté reste actif sur les appareils reliés, jusqu'à sa fin
  }

  // ----- Avec un lien reçu par e-mail -----
  if (chemin === "/compte/verifier") {
    const compte = await compteDuLien("activation");
    if (!compte) return reponse({ erreur: "lien" }, 400);
    await env.DB.prepare("UPDATE comptes SET verifie = 1, maj = ? WHERE id = ?").bind(maintenant, compte.id).run();
    return reponse(await ouvrirSession(compte));
  }
  if (chemin === "/compte/reinitialiser") {
    if (!motDePasseValide(c.motDePasse)) return reponse({ erreur: "mot de passe" }, 400);
    const compte = await compteDuLien("motdepasse");
    if (!compte) return reponse({ erreur: "lien" }, 400);
    await env.DB.batch([
      env.DB.prepare("UPDATE comptes SET mot_de_passe = ?, verifie = 1, maj = ? WHERE id = ?").bind(await hacherMotDePasse(c.motDePasse, env.PBKDF2_ITERATIONS), maintenant, compte.id),
      env.DB.prepare("DELETE FROM sessions WHERE compte = ?").bind(compte.id)
    ]);
    return reponse(await ouvrirSession(compte));
  }

  // ----- Avec une adresse e-mail -----
  const email = emailValide(c.email);
  if (!email) return reponse({ erreur: "email-invalide" }, 400);
  const empreinteEmail = await sha256("email|" + email + "|" + (env.SEL || ""));
  const compte = await env.DB.prepare("SELECT * FROM comptes WHERE email = ?").bind(empreinteEmail).first();

  if (chemin === "/compte/inscription") {
    const pseudo = pseudoValide(c.pseudo);
    if (!pseudo) return reponse({ erreur: "pseudo" }, 400);
    if (!motDePasseValide(c.motDePasse)) return reponse({ erreur: "mot de passe" }, 400);
    if (compte && compte.verifie) return reponse({ erreur: "existe" }, 409);
    const empreinteMdp = await hacherMotDePasse(c.motDePasse, env.PBKDF2_ITERATIONS);
    let k = compte;
    if (k) {
      await env.DB.prepare("UPDATE comptes SET pseudo = ?, mot_de_passe = ?, maj = ? WHERE id = ?").bind(pseudo, empreinteMdp, maintenant, k.id).run();
      k = Object.assign({}, k, { pseudo });
    } else {
      k = { id: crypto.randomUUID(), pseudo, email: empreinteEmail };
      await env.DB.prepare("INSERT INTO comptes (id, pseudo, email, mot_de_passe, verifie, cree, maj) VALUES (?, ?, ?, ?, 0, ?, ?)")
        .bind(k.id, pseudo, empreinteEmail, empreinteMdp, maintenant, maintenant).run();
    }
    const r = await envoyerLien(k, email, "activation");
    if (r.erreur) return reponse({ erreur: r.erreur }, r.statut);
    return reponse(Object.assign({ ok: true }, r));
  }
  if (chemin === "/compte/connexion") {
    if ((await compter(env, "cx-ip:" + heureIp)) > LIMITES_COMPTE.connexionsParHeure * 3 ||
        (await compter(env, "cx-adr:" + empreinteEmail + ":" + new Date().toISOString().slice(0, 13))) > LIMITES_COMPTE.connexionsParHeure) return reponse({ erreur: "limite" }, 429);
    // même calcul et même réponse que le compte existe ou non : on ne révèle pas qui est inscrit
    const stocke = compte ? compte.mot_de_passe : await hacherMotDePasse("leurre", env.PBKDF2_ITERATIONS);
    const bon = await verifierMotDePasse(c.motDePasse, stocke) && !!compte;
    if (!bon) return reponse({ erreur: "identifiants" }, 401);
    if (!compte.verifie) return reponse({ erreur: "non active" }, 403); // bon mot de passe, mais lien d'activation pas encore ouvert
    return reponse(await ouvrirSession(compte));
  }
  if (chemin === "/compte/oubli") {
    if (!compte) {
      // pas de compte : on vérifie quand même l'anti-robot, et on répond pareil
      if (!(await turnstileValide(c.turnstile, ip, env))) return reponse({ erreur: "robot" }, 403);
      return reponse({ ok: true });
    }
    const r = await envoyerLien(compte, email, "motdepasse");
    if (r.erreur) return reponse({ erreur: r.erreur }, r.statut);
    return reponse(Object.assign({ ok: true }, r));
  }
  return reponse({ erreur: "introuvable" }, 404);
}

// L'identifiant d'appareil n'est jamais gardé tel quel : seulement une empreinte salée.
async function empreinteAppareil(appareil, env) { return sha256("appareil|" + appareil + "|" + (env.SEL || "")); }

function simulation(requete, env, url) {
  const ref = url.searchParams.get("ref") || "";
  const retour = env.RETOUR_URL || "https://tchip.app/?plus=retour";
  if (url.pathname === "/plus/simulation/payer") {
    return env.DB.prepare("SELECT montant, devise FROM plus_commandes WHERE ref = ?").bind(ref).first().then(function (c) {
      return confirmerPaiement(env, { ref, payee: true, montant: c && c.montant, devise: c && c.devise })
        .then(() => Response.redirect(retour, 302));
    });
  }
  const lien = "/plus/simulation/payer?ref=" + encodeURIComponent(ref);
  return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Paiement simulé</title>' +
    '<body style="font:18px system-ui;max-width:420px;margin:40px auto;padding:0 16px;text-align:center"><h1>Paiement simulé</h1>' +
    '<p>En local seulement : aucune somme n\'est prélevée.</p><p><a href="' + lien + '" style="display:inline-block;padding:14px 24px;background:#FFC233;color:#1D1B4F;border-radius:999px;font-weight:800;text-decoration:none">Payer (simulation)</a></p>' +
    '<p><a href="' + retour.replace("plus=retour", "plus=echec") + '">Annuler</a></p></body>',
  { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

async function routePublique(requete, env) {
  const cors = enteteCors(requete, env);
  if (!cors) return json({ erreur: "origine" }, 403);
  if (requete.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (requete.method !== "POST") return json({ erreur: "methode" }, 405, cors);
  if (+(requete.headers.get("Content-Length") || 0) > LIMITES.voixOctets + 64 * 1024) return json({ erreur: "trop lourd" }, 413, cors);

  // Anti-abus d'abord (avant tout appel externe) : par appareil et par heure, puis par jour.
  // En IPv6, « l'appareil » est le préfixe /64 : un même abonné en a des milliards d'adresses, inutile de les compter une à une.
  const ip = requete.headers.get("CF-Connecting-IP") || "local";
  const jour = new Date().toISOString().slice(0, 10), heure = new Date().getUTCHours();
  const empreinte = await sha256(prefixeIp(ip) + "|" + jour + "|" + (env.SEL || ""));
  const [h, j] = await Promise.all([compter(env, "h:" + empreinte + ":" + heure), compter(env, "j:" + empreinte)]);
  if (h > LIMITES.parHeure || j > LIMITES.parJour) return json({ erreur: "limite" }, 429, cors);

  let form;
  try { form = await requete.formData(); } catch (e) { return json({ erreur: "format" }, 400, cors); }

  if (!(await turnstileValide(form.get("turnstile"), ip, env))) return json({ erreur: "robot" }, 403, cors);
  // Le quota de tout le monde ne se compte qu'après l'anti-robot : des robots avec des milliers d'adresses
  // ne doivent pas pouvoir l'épuiser et bloquer les vraies propositions de la journée.
  if ((await compter(env, "total:" + jour)) > LIMITES.totalParJour) return json({ erreur: "limite" }, 429, cors);

  let champs = null;
  try { champs = JSON.parse(String(form.get("donnees") || "")); } catch (e) { /* champs reste vide : refusé plus bas */ }
  const r = verifierProposition(champs);
  if (!r.ok) return json({ erreur: "champs", detail: r.erreurs }, 400, cors);

  const fichier = form.get("voix");
  const aVoix = fichier && typeof fichier === "object" && fichier.size > 0;
  const v = verifierVoix(aVoix ? fichier.type : "", aVoix ? fichier.size : 0, form.get("accord") === "1");
  if (!v.ok) return json({ erreur: v.erreur }, 400, cors);

  const id = crypto.randomUUID(), maintenant = Date.now(), p = r.valeur;
  const ordres = [env.DB.prepare(
    "INSERT INTO propositions (id, cree, maj, statut, expression, pays, lieu, sens, exemple, pseudo, langue, voix) VALUES (?, ?, ?, 'nouvelle', ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, maintenant, maintenant, p.expression, p.pays, p.lieu, JSON.stringify(p.sens), p.exemple, p.pseudo, p.langue, v.voix ? 1 : 0)];
  if (v.voix) {
    ordres.push(env.DB.prepare("INSERT INTO voix (proposition, type, donnees, accord) VALUES (?, ?, ?, 1)")
      .bind(id, fichier.type.split(";")[0], new Uint8Array(await fichier.arrayBuffer())));
  }
  await env.DB.batch(ordres);
  return json({ ok: true }, 201, cors);
}

// Ce qui identifie « un appareil » dans les compteurs : l'adresse IPv4 entière, ou le préfixe /64 d'une IPv6.
export function prefixeIp(ip) {   // exportée pour les tests
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (v4) return v4[1];
  if (ip.indexOf(":") === -1) return ip;
  const groupes = ip.split("::")[0].split(":").filter(Boolean); // après « :: », tout est à zéro
  while (groupes.length < 4) groupes.push("0");
  return groupes.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

async function compter(env, cle) {
  const r = await env.DB.prepare(
    "INSERT INTO limites (cle, compte, cree) VALUES (?, 1, ?) ON CONFLICT(cle) DO UPDATE SET compte = compte + 1 RETURNING compte"
  ).bind(cle, Date.now()).first();
  return r ? r.compte : 0;
}

async function turnstileValide(jeton, ip, env) {
  if (!env.TURNSTILE_SECRET || !jeton) return false; // sans clé configurée, on refuse tout : jamais d'API ouverte par erreur
  const corps = new FormData();
  corps.append("secret", env.TURNSTILE_SECRET);
  corps.append("response", String(jeton));
  if (ip !== "local") corps.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: corps });
  const d = await r.json().catch(() => ({}));
  return d.success === true;
}

// ---------- Admin ----------
const ENTETES_ADMIN = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex"
};

async function routeAdmin(requete, env, chemin) {
  if (env.DEV !== "1" && !(await accessValide(requete, env))) return new Response("Accès réservé.", { status: 403, headers: ENTETES_ADMIN });
  const m = requete.method;
  if (m === "GET" && chemin === "/") return new Response(PAGE_ADMIN, { headers: Object.assign({ "Content-Type": "text/html; charset=utf-8" }, ENTETES_ADMIN) });
  if (m === "GET" && chemin === "/admin.js") return new Response(SCRIPT_ADMIN, { headers: Object.assign({ "Content-Type": "text/javascript; charset=utf-8" }, ENTETES_ADMIN) });

  // L'API d'admin exige un en-tête maison : un autre site ne peut pas l'envoyer sans autorisation CORS (jamais donnée ici).
  if (requete.headers.get("X-Tchip-Admin") !== "1") return json({ erreur: "entete" }, 403, ENTETES_ADMIN);

  if (m === "GET" && chemin === "/api/propositions") {
    const statut = new URL(requete.url).searchParams.get("statut") || "nouvelle";
    if (STATUTS.indexOf(statut) === -1) return json({ erreur: "statut" }, 400, ENTETES_ADMIN);
    const r = await env.DB.prepare(
      "SELECT id, cree, maj, statut, expression, pays, lieu, sens, exemple, pseudo, langue, voix, note FROM propositions WHERE statut = ? ORDER BY cree DESC LIMIT 200"
    ).bind(statut).all();
    const comptes = await env.DB.prepare("SELECT statut, COUNT(*) AS n FROM propositions GROUP BY statut").all();
    return json({ propositions: r.results.map((p) => Object.assign(p, { sens: JSON.parse(p.sens) })), comptes: comptes.results }, 200, ENTETES_ADMIN);
  }
  const id = (chemin.match(/^\/api\/(?:propositions|voix|brouillon)\/([0-9a-f-]{36})$/) || [])[1];
  if (!id) return json({ erreur: "introuvable" }, 404, ENTETES_ADMIN);

  if (m === "PATCH" && chemin.startsWith("/api/propositions/")) {
    const d = await requete.json().catch(() => ({}));
    if (STATUTS.indexOf(d.statut) === -1) return json({ erreur: "statut" }, 400, ENTETES_ADMIN);
    const note = typeof d.note === "string" ? d.note.slice(0, 500) : "";
    await env.DB.prepare("UPDATE propositions SET statut = ?, note = ?, maj = ? WHERE id = ?").bind(d.statut, note, Date.now(), id).run();
    return json({ ok: true }, 200, ENTETES_ADMIN);
  }
  if (m === "DELETE" && chemin.startsWith("/api/propositions/")) {
    await supprimer(env, id);
    return json({ ok: true }, 200, ENTETES_ADMIN);
  }
  if (m === "GET" && chemin.startsWith("/api/voix/")) {
    const v = await env.DB.prepare("SELECT type, donnees FROM voix WHERE proposition = ?").bind(id).first();
    if (!v) return json({ erreur: "introuvable" }, 404, ENTETES_ADMIN);
    const octets = v.donnees instanceof ArrayBuffer ? new Uint8Array(v.donnees) : Uint8Array.from(v.donnees);
    return new Response(octets, { headers: Object.assign({ "Content-Type": v.type, "Content-Disposition": "inline" }, ENTETES_ADMIN) });
  }
  if (m === "GET" && chemin.startsWith("/api/brouillon/")) {
    const p = await env.DB.prepare("SELECT * FROM propositions WHERE id = ?").bind(id).first();
    if (!p) return json({ erreur: "introuvable" }, 404, ENTETES_ADMIN);
    return json(brouillonEntree(p), 200, ENTETES_ADMIN);
  }
  return json({ erreur: "introuvable" }, 404, ENTETES_ADMIN);
}

async function supprimer(env, id) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM voix WHERE proposition = ?").bind(id),
    env.DB.prepare("DELETE FROM propositions WHERE id = ?").bind(id)
  ]);
}

// ---------- Cloudflare Access : on revérifie le jeton nous-mêmes ----------
let certificats = null, certificatsLus = 0;
export async function accessValide(requete, env) {   // exportée pour les tests
  const jeton = requete.headers.get("Cf-Access-Jwt-Assertion");
  const equipe = String(env.ACCESS_EQUIPE || "").replace(/\/$/, "");
  if (!jeton || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(equipe) || !env.ACCESS_AUD || env.ACCESS_AUD === "A_REMPLIR") return false;
  const [t, c, s] = jeton.split(".");
  if (!t || !c || !s) return false;
  const tete = JSON.parse(b64texte(t)), charge = JSON.parse(b64texte(c));
  if (tete.alg !== "RS256") return false;
  const maintenant = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(charge.aud) ? charge.aud : [charge.aud];
  if (charge.iss !== equipe || aud.indexOf(env.ACCESS_AUD) === -1 || !(charge.exp > maintenant) || (charge.nbf && charge.nbf > maintenant + 60)) return false;
  if (!certificats || Date.now() - certificatsLus > 3600000) {
    certificats = (await (await fetch(equipe + "/cdn-cgi/access/certs")).json()).keys || [];
    certificatsLus = Date.now();
  }
  const jwk = certificats.find((k) => k.kid === tete.kid);
  if (!jwk) return false;
  const cle = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("RSASSA-PKCS1-v1_5", cle, b64octets(s), new TextEncoder().encode(t + "." + c));
}
function b64octets(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (x) => x.charCodeAt(0));
}
function b64texte(s) { return new TextDecoder().decode(b64octets(s)); }
async function sha256(t) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}

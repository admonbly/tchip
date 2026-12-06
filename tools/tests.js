/* Tests automatiques de Tchip (sans dépendance). Usage : npm test
 * - règles de la base d'expressions (verification.js)
 * - moteur d'apprentissage (apprentissage.js)
 * - stratégie hors ligne du service worker (sw.js)
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const verifier = require("../verification.js");
const A = require("../apprentissage.js");
const chargerDonnees = require("./charger-donnees.js");

const tests = [];
function test(nom, fn) { tests.push({ nom, fn }); }
function aleaFixe(graine) { let s = graine; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }
const copie = (o) => JSON.parse(JSON.stringify(o));

// ---------- Données ----------
const { expressions, pays, themes } = chargerDonnees();

test("la base publiée est valide", () => {
  assert.deepStrictEqual(verifier(expressions, pays, themes), []);
});
test("chaque pays a assez d'expressions pour une série", () => {
  Object.keys(pays).forEach((c) => assert.ok(expressions.some((e) => e.pays === c), "aucune expression pour " + c));
});
test("un pays inconnu est refusé", () => {
  const e = copie(expressions); e[3].pays = "XX";
  assert.ok(verifier(e, pays, themes).some((p) => p.includes("pays inconnu")));
});
test("une expression en double dans le même pays est refusée", () => {
  const e = copie(expressions); e.push(copie(e[0]));
  assert.ok(verifier(e, pays, themes).some((p) => p.includes("déjà présente")));
});
test("un même mot est permis dans un autre pays (sens ajusté)", () => {
  const e = copie(expressions); const autre = copie(e[0]); autre.pays = "BE";
  e.push(autre);
  assert.ok(!verifier(e, pays, themes).some((p) => p.includes("déjà présente")));
});
test("un leurre qui est un vrai sens ailleurs est refusé", () => {
  const e = copie(expressions); const i = e.findIndex((x) => x.ailleurs);
  e[i].leurres[0] = e[i].ailleurs[0].sens;
  assert.ok(verifier(e, pays, themes).some((p) => p.includes("vrai sens ailleurs")));
});
test("un thème inconnu est refusé", () => {
  const e = copie(expressions); e[0].theme = "inconnu";
  assert.ok(verifier(e, pays, themes).some((p) => p.includes("thème inconnu")));
});
test("les répliques de Momo viennent d'expressions relues, à un moment connu", () => {
  const marquees = expressions.filter((x) => x.momo);
  assert.ok(marquees.length >= 6, "Momo a des répliques locales");
  ["salut", "courage", "doucement", "merci"].forEach((m) => assert.ok(marquees.some((x) => x.momo === m), "aucune réplique « " + m + " »"));
  const e = copie(expressions); e[0].momo = "insulte";
  assert.ok(verifier(e, pays, themes).some((p) => p.includes("« momo »")));
  const c = copie(expressions); c[0].momo = "salut"; c[0].candidat = true;
  assert.ok(verifier(c, pays, themes).some((p) => p.includes("pas encore relu")));
});
test("une voix ne peut pas venir d'un autre site", () => {
  const e = copie(expressions);
  e[0].audio = { fichier: "https://pisteur.example/son.mp3", voix: "X" };
  assert.ok(verifier(e, pays, themes).some((p) => p.includes("fichier audio")));
  e[0].audio = { fichier: "audio/ci/../../secret.mp3", voix: "X" };
  assert.ok(verifier(e, pays, themes).some((p) => p.includes("fichier audio")));
  e[0].audio = { fichier: "audio/ci/woro-woro.m4a", voix: "Aya" };
  assert.ok(!verifier(e, pays, themes).some((p) => p.includes("fichier audio")));
});
test("un code pays sert au chemin du drapeau : 2 lettres majuscules seulement", () => {
  const p = copie(pays); p["../x"] = copie(p.CI);
  assert.ok(verifier(expressions, p, themes).some((x) => x.includes("2 lettres")));
});
test("« aussi » ne peut pas contenir le pays d'origine", () => {
  const e = copie(expressions); e[0].aussi = [e[0].pays];
  assert.ok(verifier(e, pays, themes).some((p) => p.includes("aussi")));
});
test("« synonymes » doit être une liste de textes", () => {
  const e = copie(expressions);
  e[0].synonymes = [];
  assert.ok(verifier(e, pays, themes).some((p) => p.includes("synonymes")));
  e[0].synonymes = ["", "x"];
  assert.ok(verifier(e, pays, themes).some((p) => p.includes("synonymes")));
  e[0].synonymes = ["s'enjailler", "enjaillement"];
  assert.ok(!verifier(e, pays, themes).some((p) => p.includes("synonymes")));
});

// ---------- Anglais ----------
const { en } = chargerDonnees();
test("la traduction anglaise couvre tout et reste jouable", () => {
  assert.deepStrictEqual(verifier.traduction(expressions, pays, themes, en), []);
});
test("une expression sans traduction est signalée", () => {
  const t = copie(en); delete t.expressions[expressions[5].pays + "|" + expressions[5].expression];
  assert.ok(verifier.traduction(expressions, pays, themes, t).some((p) => p.includes("pas de traduction")));
});
test("deux sens différents d'un même pays ne se confondent pas en anglais", () => {
  const t = copie(en), ci = expressions.filter((e) => e.pays === "CI");
  const a = ci.find((e) => e.expression === "Gaou"), b = ci.find((e) => e.expression === "Brouteur");
  t.expressions["CI|Brouteur"].sens = t.expressions["CI|Gaou"].sens;
  assert.ok(a && b && verifier.traduction(expressions, pays, themes, t).some((p) => p.includes("traduit déjà")));
});
test("les synonymes gardent le même sens en anglais", () => {
  const t = copie(en); t.expressions["CI|Y a pas drap"].sens = "No worries";
  assert.ok(verifier.traduction(expressions, pays, themes, t).some((p) => p.includes("synonymes")));
});
test("chaque texte de l'interface a sa traduction anglaise", () => {
  const fenetre = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "langues.js"), "utf8"), { window: fenetre });
  const dico = fenetre.TCHIP_LANGUES.en;
  const cles = require("./cles-interface.js")(fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8"))
    .concat(A.NOMS_RANGS, Object.keys(pays).map((c) => pays[c].region))
    .concat(["un peu", "pas mal", "très", "complètement"].map((d) => "Tu parles " + d + " {a}"));
  assert.ok(cles.length > 200);
  assert.deepStrictEqual(cles.filter((k) => !dico[k]), []);
});

// ---------- Apprentissage ----------
test("une bonne réponse fait monter le niveau et espace la révision", () => {
  let f = A.apresReponse(undefined, true, 10);
  assert.deepStrictEqual(f, { n: 1, d: 11, v: 1 });
  f = A.apresReponse(f, true, 11); assert.deepStrictEqual([f.n, f.d], [2, 14]);
  f = A.apresReponse(f, true, 14); assert.deepStrictEqual([f.n, f.d], [3, 21]);
  assert.ok(A.estMaitrise(f));
  f = A.apresReponse(f, true, 21); f = A.apresReponse(f, true, 42);
  assert.strictEqual(f.n, 4, "le niveau plafonne à 4");
});
test("trouver un mot avant sa date de révision ne le fait pas progresser", () => {
  const f = { n: 1, d: 11, v: 1 };
  assert.ok(!A.compteAujourdhui(f, 10));
  const apres = A.apresReponse(f, true, 10);
  assert.deepStrictEqual([apres.n, apres.d, apres.v], [1, 11, 2], "on ne maîtrise pas un mot en rejouant la même série");
  assert.ok(A.compteAujourdhui(f, 11));
  assert.strictEqual(A.apresReponse(f, true, 11).n, 2);
  assert.ok(A.compteAujourdhui(A.decouvrir(undefined, 10), 10), "un mot juste lu dans le lexique compte");
});
test("une erreur ramène au niveau 0 et on revoit le mot demain", () => {
  const f = A.apresReponse({ n: 3, d: 30, v: 5 }, false, 30);
  assert.deepStrictEqual(f, { n: 0, d: 31, v: 6 });
});
test("un mot lu dans le lexique n'est pas une révision", () => {
  const f = A.decouvrir(undefined, 5);
  assert.ok(!A.aReviser(f, 5));
  assert.strictEqual(A.decouvrir(f, 9), f, "découvrir ne remet pas à zéro un mot connu");
});
test("une série met les révisions dues en premier, sans doublon", () => {
  const ci = expressions.filter((e) => e.pays === "CI");
  const savoir = {};
  savoir[A.cle(ci[0])] = { n: 2, d: 3, v: 2 };     // due
  savoir[A.cle(ci[1])] = { n: 4, d: 99, v: 6 };    // pas due
  const serie = A.composerSerie(ci, savoir, 5, aleaFixe(7), 8);
  assert.strictEqual(serie.length, 8);
  assert.ok(serie.includes(ci[0]), "le mot à réviser est dans la série");
  assert.ok(!serie.includes(ci[1]), "le mot maîtrisé et pas dû laisse la place aux nouveaux");
  assert.strictEqual(new Set(serie).size, serie.length);
});
test("une petite liste donne une série plus courte", () => {
  const petite = expressions.filter((e) => e.pays === "TD").slice(0, 3);
  assert.strictEqual(A.composerSerie(petite, {}, 1, aleaFixe(1), 8).length, 3);
});
test("question « sens » : 4 propositions dont la bonne", () => {
  const e = expressions[0];
  const q = A.question(e, [], {}, aleaFixe(3));
  assert.strictEqual(q.type, "sens");
  assert.strictEqual(q.options.length, 4);
  assert.strictEqual(q.options[q.bonne], e.sens);
});
test("question inverse : réservée aux mots connus, intrus du même pays au sens différent", () => {
  const cm = expressions.filter((e) => e.pays === "CM");
  const e = cm[0];
  assert.strictEqual(A.question(e, cm, {}, () => 0).type, "sens", "jamais d'inverse pour un mot jamais vu");
  const savoir = {}; savoir[A.cle(e)] = { n: 1, d: 1, v: 1 };
  for (let g = 1; g < 30; g++) {
    const q = A.question(e, cm, savoir, aleaFixe(g));
    if (q.type !== "inverse") continue;
    assert.strictEqual(q.options[q.bonne], e.expression);
    q.options.forEach((o) => {
      const x = cm.find((y) => y.expression === o);
      assert.ok(x, "intrus du même pays");
      if (o !== e.expression) assert.notStrictEqual(x.sens, e.sens);
    });
  }
});
test("synonymes du même pays : jamais deux bonnes réponses dans une question inverse", () => {
  const ci = expressions.filter((e) => e.pays === "CI");
  const e = ci.find((x) => x.expression === "Ya fohi");
  const savoir = {}; savoir[A.cle(e)] = { n: 2, d: 1, v: 2 };
  for (let g = 1; g < 60; g++) {
    const q = A.question(e, ci, savoir, aleaFixe(g));
    assert.ok(!q.options.includes("Y a pas drap"), "« Y a pas drap » a le même sens que « Ya fohi »");
  }
});
test("tampons : 25, 50, 75 et 100 % de mots maîtrisés, rien pour un mot simplement vu", () => {
  const r = (total, maitrises) => A.rang({ total, vus: total, maitrises });
  assert.strictEqual(A.rang({ total: 20, vus: 12, maitrises: 0 }), 0, "voir des mots ne suffit pas");
  assert.strictEqual(r(20, 4), 0);
  assert.strictEqual(r(20, 5), 1);   // 25 %
  assert.strictEqual(r(20, 9), 1);
  assert.strictEqual(r(20, 10), 2);  // 50 %
  assert.strictEqual(r(20, 15), 3);  // 75 %
  assert.strictEqual(r(20, 19), 3);
  assert.strictEqual(r(20, 20), 4);  // 100 %
  assert.strictEqual(r(23, 6), 1, "on arrondit au mot supérieur : 25 % de 23 = 6 mots");
  assert.strictEqual(r(23, 5), 0);
});
test("un 8/8 ne donne pas de tampon, mais la progression se voit", () => {
  const td = expressions.filter((e) => e.pays === "TD"), s = {};
  td.slice(0, 8).forEach((e) => { s[A.cle(e)] = A.apresReponse(undefined, true, 10); });
  const p = A.progression(td, s);
  assert.deepStrictEqual([p.vus, p.maitrises, p.enCours, A.rang(p)], [8, 0, 8, 0]);
  // avancement = points / (MAITRISE × total) ; 8 mots à 1 point, calculé sur le nombre réel du pays
  assert.strictEqual(Math.round(A.avancement(p) * 100), Math.round(8 / (3 * td.length) * 100));
  // le lendemain, les mêmes mots retrouvés au bon moment avancent encore (8 mots à 2 points)
  td.slice(0, 8).forEach((e) => { s[A.cle(e)] = A.apresReponse(s[A.cle(e)], true, 11); });
  assert.strictEqual(Math.round(A.avancement(A.progression(td, s)) * 100), Math.round(16 / (3 * td.length) * 100));
  // lu dans le lexique seulement : rencontré, mais rien de gagné
  const lu = {}; lu[A.cle(td[9])] = A.decouvrir(undefined, 10);
  const q = A.progression(td, lu);
  assert.deepStrictEqual([q.vus, q.enCours, A.avancement(q)], [1, 0, 0]);
});
test("prochain tampon : combien de mots il manque", () => {
  const p = { total: 23, vus: 10, maitrises: 7 };
  assert.deepStrictEqual(A.prochainPalier(p), { rang: 2, nom: "Voyageur", seuil: 50, requis: 12, manque: 5 });
  assert.strictEqual(A.pourcentage(p), 30);
  assert.strictEqual(A.prochainPalier({ total: 5, vus: 5, maitrises: 5 }), null);
  assert.strictEqual(A.prochainPalier({ total: 2, vus: 0, maitrises: 0 }).requis, 1, "petit pays : au moins un mot");
});
test("l'accent suit le pays le mieux maîtrisé (3 mots minimum)", () => {
  assert.strictEqual(A.accent({ CI: { total: 20, vus: 5, maitrises: 2 } }), null);
  const a = A.accent({ CI: { total: 20, vus: 10, maitrises: 4 }, TD: { total: 2, vus: 2, maitrises: 2 }, SN: { total: 10, vus: 9, maitrises: 8 } });
  assert.strictEqual(a.code, "SN");
  assert.strictEqual(a.degre, "très");
});

// ---------- Propositions (api/src/regles.js, utilisé par le Worker) ----------
const regles = () => import("../api/src/regles.js");
const propositionOk = { expression: "Long crayon", pays: "CM", lieu: "Douala", sens: [{ sens: "Une personne très diplômée" }, { sens: "Un intello", ou: "chez les jeunes" }], exemple: "", pseudo: "Aya" };
test("une proposition correcte est acceptée et nettoyée", async () => {
  const R = await regles();
  const r = R.verifierProposition(Object.assign({}, propositionOk, { expression: "  Long​   crayon\n" }));
  assert.ok(r.ok, r.erreurs.join(", "));
  assert.strictEqual(r.valeur.expression, "Long crayon");
  assert.strictEqual(r.valeur.sens.length, 2);
});
test("le serveur refuse les propositions incomplètes, trop longues ou envoyées par un robot", async () => {
  const R = await regles();
  const pas = (x) => !R.verifierProposition(Object.assign({}, propositionOk, x)).ok;
  assert.ok(pas({ expression: "" }));
  assert.ok(pas({ expression: "x".repeat(61) }));
  assert.ok(pas({ pays: "<script>" }));
  assert.ok(pas({ pays: "AUTRE", lieu: "" }));
  assert.ok(pas({ sens: [] }));
  assert.ok(pas({ sens: [{ sens: "a" }, { sens: "b" }, { sens: "c" }, { sens: "d" }] }));
  assert.ok(pas({ site: "https://spam.example" }), "le champ piège trahit les robots");
  assert.ok(R.verifierProposition(Object.assign({}, propositionOk, { pays: "AUTRE", lieu: "Gabon" })).ok);
});
test("une voix demande l'accord de publication, un format audio et 1 Mo au plus", async () => {
  const R = await regles();
  assert.deepStrictEqual(R.verifierVoix("", 0, false), { ok: true, voix: false });
  assert.strictEqual(R.verifierVoix("audio/mp4", 50000, false).erreur, "accord");
  assert.strictEqual(R.verifierVoix("audio/mp4", 2 * 1024 * 1024, true).erreur, "voix trop lourde");
  assert.strictEqual(R.verifierVoix("text/html", 500, true).erreur, "format de voix");
  assert.ok(R.verifierVoix("audio/mpeg", 50000, true).ok);
});
test("une proposition acceptée donne un brouillon prêt à compléter", async () => {
  const R = await regles();
  const b = R.brouillonEntree(Object.assign({}, propositionOk, { sens: JSON.stringify(propositionOk.sens) }));
  assert.ok(b.fr.includes('expression: "Long crayon"') && b.fr.includes("ailleurs:") && b.fr.includes("À ÉCRIRE"));
  assert.ok(b.en.includes('"CM|Long crayon"'));
  assert.strictEqual(b.credit, "Proposé par Aya (Douala)");
});

// ---------- Tchip+ (api/src/plus.js et paiement.js) ----------
test("Tchip+ : codes d'activation uniformes, lisibles et reconnus quelle que soit la saisie", async () => {
  const P = await import("../api/src/plus.js");
  const code = P.nouveauCode(new Uint8Array([0, 1, 2, 3, 31, 32, 33, 63, 255, 128, 7, 8]));
  assert.ok(P.FORMAT_CODE.test(code), code);
  assert.ok(!/[IO01]/.test(code.slice(6)), "aucun signe ambigu");
  assert.strictEqual(P.normaliserCode(" tchip " + code.slice(6).toLowerCase().replace(/-/g, " ")), code);
  assert.strictEqual(P.normaliserCode(code.replace(/-/g, "")), code);
  assert.strictEqual(P.normaliserCode("TCHIP-0000-1111-IIII"), "", "signes ambigus refusés");
  assert.strictEqual(P.normaliserCode("TCHIP-ABCD"), "");
  assert.throws(() => P.nouveauCode(new Uint8Array(4)));
});
test("Tchip+ : seules les offres bien formées sont vendues, et une commande vise un vrai pass", async () => {
  const P = await import("../api/src/plus.js");
  const offres = P.lireOffres(JSON.stringify([
    { id: "mois", nom: "1 mois", jours: 30, prix: 1000, devise: "XOF" },
    { id: "<b>", nom: "x", jours: 30, prix: 1, devise: "XOF" },
    { id: "an", nom: "1 an", jours: 365, prix: -5, devise: "XOF" },
    { id: "gratuit", nom: "?", jours: 9999, prix: 1, devise: "XOF" }
  ]));
  assert.deepStrictEqual(offres.map((o) => o.id), ["mois"]);
  assert.deepStrictEqual(P.lireOffres("pas du json"), []);
  assert.deepStrictEqual(P.lireOffres(undefined), []);
  const app = "0123456789abcdef0123456789abcdef", methodes = ["wave", "orange"];
  assert.ok(P.verifierCommande({ pass: "mois", methode: "wave", appareil: app }, offres, methodes).ok);
  assert.strictEqual(P.verifierCommande({ pass: "an", methode: "wave", appareil: app }, offres, methodes).erreur, "pass");
  assert.strictEqual(P.verifierCommande({ pass: "mois", methode: "bitcoin", appareil: app }, offres, methodes).erreur, "methode");
  assert.strictEqual(P.verifierCommande({ pass: "mois", methode: "wave", appareil: "moi" }, offres, methodes).erreur, "appareil");
});
test("Tchip+ : un pass prolonge l'abonnement en cours, sinon part d'aujourd'hui ; le paiement doit correspondre", async () => {
  const P = await import("../api/src/plus.js");
  const maintenant = Date.UTC(2026, 10, 30);
  assert.strictEqual(P.nouvelleFin(0, maintenant, 30), maintenant + 30 * P.JOUR);
  assert.strictEqual(P.nouvelleFin(maintenant + 10 * P.JOUR, maintenant, 30), maintenant + 40 * P.JOUR, "les jours restants ne sont pas perdus");
  assert.strictEqual(P.nouvelleFin(maintenant - 5 * P.JOUR, maintenant, 30), maintenant + 30 * P.JOUR, "un pass expiré repart d'aujourd'hui");
  const cmd = { montant: 1000, devise: "XOF" };
  assert.ok(P.paiementConforme(cmd, { payee: true, montant: 1000, devise: "xof" }));
  assert.ok(!P.paiementConforme(cmd, { payee: true, montant: 100, devise: "XOF" }), "montant différent");
  assert.ok(!P.paiementConforme(cmd, { payee: false }), "paiement refusé");
  assert.ok(!P.paiementConforme(null, { payee: true }));
  assert.ok(P.paiementConforme(cmd, { payee: true, montantCentimes: 100000, devise: "XOF" }), "Jèko : montant en centimes");
  assert.ok(!P.paiementConforme(cmd, { payee: true, montantCentimes: 50000, devise: "XOF" }), "Jèko : moitié du prix");
});
test("Tchip+ : aucun paiement simulé en ligne, aucun fournisseur sans ses clés", async () => {
  const { fournisseur } = await import("../api/src/paiement.js");
  assert.strictEqual(fournisseur({ PAIEMENT: "simulation" }), null, "simulation refusée hors local");
  assert.ok(fournisseur({ PAIEMENT: "simulation", DEV: "1" }));
  assert.strictEqual(fournisseur({ PAIEMENT: "jeko" }), null, "Jèko sans clés : rien à vendre");
  assert.strictEqual(fournisseur({ PAIEMENT: "jeko", JEKO_API_KEY: "k", JEKO_API_KEY_ID: "i", JEKO_STORE_ID: "s" }), null, "pas de vente sans secret de webhook");
  assert.ok(fournisseur({ PAIEMENT: "jeko", JEKO_API_KEY: "k", JEKO_API_KEY_ID: "i", JEKO_STORE_ID: "s", JEKO_WEBHOOK_SECRET: "w" }));
  assert.strictEqual(fournisseur({}), null);
  assert.strictEqual(fournisseur({ PAIEMENT: "toString" }), null);
});
test("Tchip+ : une notification Jèko n'est crue que si sa signature est bonne", async () => {
  const { FOURNISSEURS, signatureValide } = await import("../api/src/paiement.js");
  const secret = "secret-de-test", corps = JSON.stringify({ status: "success", transactionType: "payment", amount: { amount: 50000, currency: "XOF" }, transactionDetails: { reference: "ref-12345" } });
  const signe = require("crypto").createHmac("sha256", secret).update(corps).digest("hex");
  assert.ok(await signatureValide(corps, signe, secret));
  assert.ok(await signatureValide(corps, signe.toUpperCase(), secret), "hexadécimal en majuscules accepté");
  assert.ok(!(await signatureValide(corps + " ", signe, secret)), "corps modifié");
  assert.ok(!(await signatureValide(corps, signe, "autre-secret")));
  assert.ok(!(await signatureValide(corps, "", secret)));
  const req = (sig, evt) => ({ text: async () => corps, headers: { get: (n) => (n === "Jeko-Signature" ? sig : n === "Jeko-Event" ? evt : null) } });
  const env = { JEKO_WEBHOOK_SECRET: secret };
  assert.deepStrictEqual(await FOURNISSEURS.jeko.lireNotification(req(signe, "TRANSACTION_COMPLETED"), env), { ref: "ref-12345", payee: true, montantCentimes: 50000, devise: "XOF" });
  assert.strictEqual(await FOURNISSEURS.jeko.lireNotification(req("faux", "TRANSACTION_COMPLETED"), env), null, "fausse signature");
  assert.deepStrictEqual(await FOURNISSEURS.jeko.lireNotification(req(signe, "ESCROW_HELD"), env), { ignorer: true });
});

// ---------- Compte (api/src/compte.js et email.js) ----------
test("compte : pseudo, adresse e-mail et mot de passe sont contrôlés", async () => {
  const K = await import("../api/src/compte.js");
  assert.strictEqual(K.pseudoValide("  Aya   de Yop "), "Aya de Yop");
  assert.strictEqual(K.pseudoValide("A"), "", "trop court");
  assert.strictEqual(K.pseudoValide("<script>"), "", "signes interdits");
  assert.strictEqual(K.pseudoValide("Kouassi_N'Guessan-2"), "Kouassi_N'Guessan-2");
  assert.strictEqual(K.emailValide(" Aya.K@Exemple.CI "), "aya.k@exemple.ci");
  assert.strictEqual(K.emailValide("aya@exemple"), "", "sans domaine complet");
  assert.strictEqual(K.emailValide("aya exemple.ci"), "");
  assert.strictEqual(K.emailValide("<a@b.ci>"), "");
  assert.ok(!K.motDePasseValide("court"));
  assert.ok(K.motDePasseValide("un bon mot de passe"));
});
test("compte : liens à usage unique imprévisibles, mots de passe jamais gardés en clair", async () => {
  const K = await import("../api/src/compte.js");
  const j = K.jetonLien(require("crypto").randomBytes(32));
  assert.ok(K.FORMAT_JETON.test(j));
  assert.notStrictEqual(j, K.jetonLien(require("crypto").randomBytes(32)));
  const h = await K.hacherMotDePasse("mangue piment 225", 10000);
  assert.ok(h.startsWith("pbkdf2$10000$") && !h.includes("mangue"), "empreinte seulement");
  assert.notStrictEqual(h, await K.hacherMotDePasse("mangue piment 225", 10000), "sel différent à chaque fois");
  assert.ok(await K.verifierMotDePasse("mangue piment 225", h));
  assert.ok(!(await K.verifierMotDePasse("mangue piment 226", h)));
  assert.ok(!(await K.verifierMotDePasse("x", "n'importe quoi")));
});
test("compte : aucun e-mail simulé en ligne ; les e-mails n'injectent rien", async () => {
  const { fournisseurEmail, messageCompte } = await import("../api/src/email.js");
  assert.strictEqual(fournisseurEmail({ EMAIL: "simulation" }), null);
  assert.ok(fournisseurEmail({ EMAIL: "simulation", DEV: "1" }));
  assert.strictEqual(fournisseurEmail({ EMAIL: "resend" }), null, "Resend sans clé : compte fermé");
  assert.ok(fournisseurEmail({ EMAIL: "resend", RESEND_CLE: "re_test" }));
  const m = messageCompte("activation", "https://tchip.app/?verifier=abc", "<b>Aya</b>", "fr");
  assert.ok(m.sujet.includes("Active") && m.texte.includes("https://tchip.app/?verifier=abc"));
  assert.ok(!m.html.includes("<b>Aya</b>") && m.html.includes("&lt;b&gt;Aya"), "pseudo échappé dans le HTML");
  assert.ok(messageCompte("motdepasse", "x", "Aya", "en").sujet.includes("password"));
});

test("les compteurs anti-abus voient une IPv4 entière et une IPv6 par /64", async () => {
  const { prefixeIp } = await import("../api/src/index.js");
  assert.strictEqual(prefixeIp("203.0.113.9"), "203.0.113.9");
  assert.strictEqual(prefixeIp("::ffff:203.0.113.9"), "203.0.113.9");
  assert.strictEqual(prefixeIp("2001:db8:ABCD:12:aaaa:bbbb:cccc:1"), "2001:db8:abcd:12::/64");
  assert.strictEqual(prefixeIp("2001:db8:abcd:12::1"), prefixeIp("2001:0db8:abcd:0012:ffff::9"), "même /64, même empreinte");
  assert.strictEqual(prefixeIp("2001:db8::1"), "2001:db8:0:0::/64");
  assert.notStrictEqual(prefixeIp("2001:db8:abcd:12::1"), prefixeIp("2001:db8:abcd:13::1"));
  assert.strictEqual(prefixeIp("local"), "local");
});

test("l'admin n'ouvre qu'avec un vrai jeton Cloudflare Access (signature, audience, expiration)", async () => {
  const { accessValide } = await import("../api/src/index.js");
  const { subtle } = globalThis.crypto;
  const paire = await subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = Object.assign(await subtle.exportKey("jwk", paire.publicKey), { kid: "cle1" });
  const equipe = "https://tchip.cloudflareaccess.com", env = { ACCESS_EQUIPE: equipe, ACCESS_AUD: "aud-tchip" };
  const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
  async function jeton(charge, cle) {
    const debut = b64({ alg: "RS256", kid: "cle1" }) + "." + b64(charge);
    const sig = await subtle.sign("RSASSA-PKCS1-v1_5", cle || paire.privateKey, Buffer.from(debut));
    return debut + "." + Buffer.from(sig).toString("base64url");
  }
  const req = (j) => ({ headers: { get: (n) => (n === "Cf-Access-Jwt-Assertion" ? j : null) } });
  const fetchAvant = globalThis.fetch;
  globalThis.fetch = async () => ({ json: async () => ({ keys: [jwk] }) });
  try {
    const maintenant = Math.floor(Date.now() / 1000), bon = { iss: equipe, aud: ["aud-tchip"], exp: maintenant + 600 };
    assert.strictEqual(await accessValide(req(await jeton(bon)), env), true);
    assert.strictEqual(await accessValide(req(null), env), false, "sans jeton");
    assert.strictEqual(await accessValide(req(await jeton(Object.assign({}, bon, { aud: ["autre-app"] }))), env), false, "mauvaise audience");
    assert.strictEqual(await accessValide(req(await jeton(Object.assign({}, bon, { exp: maintenant - 10 }))), env), false, "expiré");
    assert.strictEqual(await accessValide(req(await jeton(Object.assign({}, bon, { iss: "https://pirate.cloudflareaccess.com" }))), env), false, "autre équipe");
    const autre = await subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    assert.strictEqual(await accessValide(req(await jeton(bon, autre.privateKey)), env), false, "signé par une autre clé");
    assert.strictEqual(await accessValide(req(await jeton(bon)), { ACCESS_EQUIPE: equipe, ACCESS_AUD: "A_REMPLIR" }), false, "Access pas configuré : tout est refusé");
  } finally { globalThis.fetch = fetchAvant; }
});

// ---------- Momo (momo.js) ----------
test("Momo se dessine dans chaque humeur et chaque tenue, sans trou", () => {
  const M = require("../momo.js");
  Object.keys(pays).forEach((c) => assert.ok(M.TENUES[c], "pas de tenue pour " + c + " (à ajouter dans momo.js)"));
  [null].concat(Object.keys(pays)).forEach((c) => M.HUMEURS.forEach((h, i) => {
    const s = M.dessin(h, M.tenue(c, c && pays[c].region), i);
    assert.ok(!/undefined|NaN/.test(s), h + " " + c + " : dessin incomplet");
    assert.ok(s.includes('class="yeux"') || h === "dodo", h + " : pas d'yeux");
  }));
  assert.strictEqual(M.tenue("CI", "Afrique de l'Ouest").motif, "wax");
  assert.strictEqual(M.tenue("XX").motif, "wax", "un pays inconnu porte la tenue Tchip");
});

// ---------- Sons (sons.js), sur un faux moteur audio ----------
test("la voix de Momo babille selon son humeur, et se tait sans bruitages", () => {
  let notes = 0, erreur = null;
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime(v) { if (!(v > 0)) erreur = "rampe vers " + v; }, linearRampToValueAtTime() {} });
  const noeud = () => ({ connect() {}, frequency: param(), gain: param(), Q: param(), type: "", start() { notes++; }, stop() {} });
  function FauxAudio() {
    this.currentTime = 0; this.state = "running"; this.sampleRate = 8000; this.destination = {};
    this.createOscillator = noeud; this.createGain = noeud; this.createBiquadFilter = noeud; this.createDynamicsCompressor = noeud;
    this.createBufferSource = noeud; this.createBuffer = () => ({ getChannelData: () => new Float32Array(8) });
    this.resume = this.suspend = () => Promise.resolve();
  }
  const fenetre = { AudioContext: FauxAudio };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "sons.js"), "utf8"), Object.assign(fenetre, { navigator: {}, setTimeout, clearTimeout, setInterval, clearInterval }));
  const S = fenetre.TCHIP_SONS;
  ["momo-joie", "momo-neutre", "momo-triste", "momo-dodo"].forEach((v) => {
    const avant = notes; S.jouer(v);
    assert.ok(notes > avant, v + " ne joue rien");
  });
  assert.strictEqual(erreur, null, erreur);
  S.regler({ bruitages: false }); const avant = notes; S.jouer("momo-joie");
  assert.strictEqual(notes, avant, "bruitages coupés : Momo se tait aussi");
});

// ---------- Service worker ----------
function mondeSw(reseau) {
  const code = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8").replace("var DELAI_RESEAU = 4000;", "var DELAI_RESEAU = 50;");
  const stock = new Map(), ecouteurs = {};
  const cache = {
    match: async (req) => stock.get(typeof req === "string" ? "http://x/" + req : req.url.split("?")[0]),
    put: async (req, rep) => { stock.set(req.url, rep); },
    add: async (url) => { stock.set("http://x/" + url, { status: 200, corps: "cache:" + url }); }
  };
  vm.runInNewContext(code, {
    self: { addEventListener: (t, f) => (ecouteurs[t] = f), location: { origin: "http://x" }, skipWaiting: async () => {}, clients: { claim: async () => {} } },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true },
    fetch: (req) => reseau === "coupé" ? Promise.reject(new Error("hors ligne"))
      : new Promise((ok) => setTimeout(() => ok({ status: 200, corps: "réseau", clone() { return this; } }), reseau === "lent" ? 300 : 5)),
    Response: { error: () => ({ status: 0 }) }, URL, Promise, setTimeout
  });
  return {
    installer: () => new Promise((ok) => ecouteurs.install({ waitUntil: (p) => p.then(ok) })),
    demander: (url, mode) => new Promise((ok) => ecouteurs.fetch({ request: { method: "GET", url, mode: mode || "cors" }, respondWith: ok })),
    ecouteurs, stock
  };
}
test("hors ligne : le jeu sort du cache", async () => {
  const w = mondeSw("coupé"); await w.installer();
  assert.strictEqual((await w.demander("http://x/app.js")).corps, "cache:app.js");
  assert.strictEqual((await w.demander("http://x/page?x=1", "navigate")).corps, "cache:index.html");
});
test("en ligne : la dernière version du réseau est servie", async () => {
  const w = mondeSw("normal"); await w.installer();
  assert.strictEqual((await w.demander("http://x/app.js")).corps, "réseau");
});
test("réseau lent : le cache répond sans attendre", async () => {
  const w = mondeSw("lent"); await w.installer();
  assert.strictEqual((await w.demander("http://x/styles.css")).corps, "cache:styles.css");
});
test("les voix (audio/) sont servies mais jamais mises en cache", async () => {
  const w = mondeSw("normal"); await w.installer();
  assert.strictEqual((await w.demander("http://x/audio/ci/woro-woro.m4a")).corps, "réseau");
  assert.strictEqual((await w.demander("http://x/app.js")).corps, "réseau");
  assert.ok(!w.stock.has("http://x/audio/ci/woro-woro.m4a") && w.stock.has("http://x/app.js"), "le jeu est gardé, la voix non");
  const coupe = mondeSw("coupé"); await coupe.installer();
  assert.strictEqual((await coupe.demander("http://x/audio/ci/woro-woro.m4a")).status, 0, "hors ligne, pas de voix : rien n'a été gardé");
});
test("les autres domaines ne sont pas interceptés", () => {
  const w = mondeSw("normal"); let pris = false;
  w.ecouteurs.fetch({ request: { method: "GET", url: "https://nom.telemetrydeck.com/v2/" }, respondWith: () => (pris = true) });
  assert.ok(!pris);
});

(async () => {
  let echecs = 0;
  for (const t of tests) {
    try { await t.fn(); console.log("✓ " + t.nom); }
    catch (e) { echecs++; console.log("✗ " + t.nom + "\n    " + e.message); }
  }
  console.log("\n" + (tests.length - echecs) + "/" + tests.length + " tests réussis");
  process.exit(echecs ? 1 : 0);
})();

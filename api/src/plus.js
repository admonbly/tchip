/* Tchip+ — règles de l'abonnement, sans dépendance à Cloudflare : utilisées par le Worker et testées par npm test.
 *
 * Pas de compte : un achat confirmé crée (ou prolonge) un CODE D'ACTIVATION, valable jusqu'à une date de fin.
 * L'appareil qui a payé y est rattaché d'office ; le code (ou le lien qui le contient) active jusqu'à 3 appareils.
 * Les appareils sont désignés par un identifiant anonyme tiré au hasard dans l'app, jamais en clair côté serveur
 * (on n'en garde qu'une empreinte salée). Les pass ne se renouvellent pas tout seuls : à la fin, retour au gratuit.
 */

export const JOUR = 86400000;
export const MAX_APPAREILS = 3;
// 32 signes sans I, O, 0 ni 1 (rien à confondre en recopiant) ; 12 signes = 60 bits de hasard.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const FORMAT_CODE = /^TCHIP-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
const APPAREIL = /^[0-9a-f]{32}$/;

// octets : 12 octets aléatoires (crypto.getRandomValues). 256 est un multiple de 32 : tirage uniforme.
export function nouveauCode(octets) {
  if (!octets || octets.length < 12) throw new Error("12 octets aléatoires attendus");
  let s = "";
  for (let i = 0; i < 12; i++) s += ALPHABET[octets[i] % 32];
  return "TCHIP-" + s.slice(0, 4) + "-" + s.slice(4, 8) + "-" + s.slice(8);
}

// Accepte « tchip 7k2p-9qxm 4hda », « TCHIP7K2P9QXM4HDA »… ; renvoie la forme canonique, ou "" si invalide.
export function normaliserCode(saisi) {
  let c = String(saisi || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (c.startsWith("TCHIP")) c = c.slice(5);
  const code = c.length === 12 ? "TCHIP-" + c.slice(0, 4) + "-" + c.slice(4, 8) + "-" + c.slice(8) : "";
  return FORMAT_CODE.test(code) ? code : "";
}

// Les pass en vente, réglés côté serveur (variable PLUS_OFFRES, en JSON) :
// [{ "id": "mois", "nom": "1 mois", "jours": 30, "prix": 1000, "devise": "XOF" }, …]. Les entrées invalides sont ignorées.
export function lireOffres(texte) {
  let liste;
  try { liste = JSON.parse(texte || "[]"); } catch (e) { return []; }
  if (!Array.isArray(liste)) return [];
  return liste.filter((o) => o && typeof o === "object" &&
    /^[a-z0-9-]{1,20}$/.test(o.id) && typeof o.nom === "string" && o.nom.trim() && o.nom.length <= 40 &&
    Number.isInteger(o.jours) && o.jours >= 1 && o.jours <= 400 &&
    Number.isInteger(o.prix) && o.prix > 0 && /^[A-Z]{3}$/.test(o.devise))
    .map((o) => ({ id: o.id, nom: o.nom.trim(), jours: o.jours, prix: o.prix, devise: o.devise }));
}

// Une commande reçue de l'app : un pass existant, un moyen de paiement proposé, un identifiant d'appareil
// bien formé, une langue connue.
export function verifierCommande(champs, offres, methodes) {
  const c = champs && typeof champs === "object" ? champs : {};
  const offre = (offres || []).find((o) => o.id === c.pass);
  if (!offre) return { ok: false, erreur: "pass" };
  if (methodes && methodes.indexOf(c.methode) === -1) return { ok: false, erreur: "methode" };
  if (!APPAREIL.test(String(c.appareil || ""))) return { ok: false, erreur: "appareil" };
  return { ok: true, offre, methode: c.methode, appareil: c.appareil, langue: c.langue === "en" ? "en" : "fr" };
}
export function appareilValide(a) { return APPAREIL.test(String(a || "")); }

// Nouvelle date de fin : on prolonge à partir de la fin en cours si elle n'est pas passée, sinon à partir de maintenant.
export function nouvelleFin(finActuelle, maintenant, jours) {
  return Math.max(Number(finActuelle) || 0, maintenant) + jours * JOUR;
}

// La notification de paiement correspond-elle à la commande ? (même montant, même devise, quand le fournisseur les donne)
// montantCentimes : ce que donne Jèko (ses montants sont en centimes). On accepte aussi le montant en francs, au cas où :
// l'unité exacte du webhook est à confirmer à la première vraie transaction (la signature, elle, est déjà vérifiée).
export function paiementConforme(commande, notif) {
  if (!commande || !notif || notif.payee !== true) return false;
  if (notif.montant !== undefined && Number(notif.montant) !== commande.montant) return false;
  if (notif.montantCentimes !== undefined && Number(notif.montantCentimes) !== commande.montant * 100 && Number(notif.montantCentimes) !== commande.montant) return false;
  if (notif.devise !== undefined && String(notif.devise).toUpperCase() !== commande.devise) return false;
  return true;
}

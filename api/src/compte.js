/* Tchip — règles du compte (facultatif), sans dépendance à Cloudflare : utilisées par le Worker et testées par npm test.
 *
 * Un compte = un pseudo (jamais de nom ni de prénom), une adresse e-mail (activée par un lien reçu par e-mail)
 * et un mot de passe. Il sert à retrouver son Tchip+ sur un nouveau téléphone ; la progression du jeu reste sur l'appareil.
 * Ce qu'on garde : le pseudo, une EMPREINTE salée de l'adresse (jamais l'adresse en clair : les e-mails partent vers
 * l'adresse que la personne vient de taper), et une empreinte du mot de passe (PBKDF2-SHA-256, sel aléatoire).
 */

export const LIMITES_COMPTE = {
  pseudo: 30, motDePasseMin: 8, motDePasseMax: 128,
  lienHeures: 24,                              // un lien d'activation ou de nouveau mot de passe vaut 24 heures
  mailsParAdresseParJour: 3, mailsParAppareilReseauParHeure: 5,
  connexionsParHeure: 10,
  sessionJours: 365
};

// Pseudo : 2 à 30 signes, lettres (accents compris), chiffres, espace, point, tiret, apostrophe, tiret bas.
export function pseudoValide(p) {
  const s = typeof p === "string" ? p.trim().replace(/\s+/g, " ") : "";
  return s.length >= 2 && s.length <= LIMITES_COMPTE.pseudo && /^[\p{L}\p{N} ._'’-]+$/u.test(s) ? s : "";
}

// Adresse e-mail : en minuscules, sans espace, une forme simple (nom@domaine.tld). La vraie preuve, c'est le lien d'activation.
export function emailValide(e) {
  const s = String(e || "").trim().toLowerCase();
  return s.length <= 254 && /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/.test(s) ? s : "";
}

export function motDePasseValide(m) {
  return typeof m === "string" && m.length >= LIMITES_COMPTE.motDePasseMin && m.length <= LIMITES_COMPTE.motDePasseMax;
}

// Jeton des liens envoyés par e-mail (activation, nouveau mot de passe) : 32 octets aléatoires, en hexadécimal.
export function jetonLien(octets) {
  return Array.from(octets, (b) => b.toString(16).padStart(2, "0")).join("");
}
export const FORMAT_JETON = /^[0-9a-f]{64}$/;

// ---------- Mots de passe : PBKDF2-SHA-256 (WebCrypto, présent dans les Workers et dans Node) ----------
function b64(octets) { let s = ""; for (const o of octets) s += String.fromCharCode(o); return btoa(s); }
function deB64(t) { return Uint8Array.from(atob(t), (c) => c.charCodeAt(0)); }
async function pbkdf2(motDePasse, sel, iterations) {
  const cle = await crypto.subtle.importKey("raw", new TextEncoder().encode(motDePasse), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: sel, iterations }, cle, 256));
}
// Renvoie « pbkdf2$<itérations>$<sel>$<empreinte> » : tout ce qu'il faut pour revérifier, rien pour retrouver le mot de passe.
export async function hacherMotDePasse(motDePasse, iterations) {
  const n = Math.max(10000, Number(iterations) || 100000);
  const sel = crypto.getRandomValues(new Uint8Array(16));
  return "pbkdf2$" + n + "$" + b64(sel) + "$" + b64(await pbkdf2(motDePasse, sel, n));
}
export async function verifierMotDePasse(motDePasse, stocke) {
  const [algo, n, sel, attendu] = String(stocke || "").split("$");
  if (algo !== "pbkdf2" || !sel || !attendu) return false;
  const calcule = await pbkdf2(String(motDePasse || ""), deB64(sel), Number(n));
  const ref = deB64(attendu);
  if (calcule.length !== ref.length) return false;
  let diff = 0;
  for (let i = 0; i < ref.length; i++) diff |= calcule[i] ^ ref[i]; // comparaison en temps constant
  return diff === 0;
}

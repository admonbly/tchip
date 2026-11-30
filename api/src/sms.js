/* Tchip — envoi des SMS (codes de vérification du compte).
 *
 * Chaque fournisseur sait : envoyer(numero, texte, env) → { ok } (lève une erreur en cas d'échec).
 * Le numéro n'est utilisé que le temps de l'envoi : il n'est jamais enregistré en clair.
 * Le fournisseur actif se choisit avec la variable SMS. Sans fournisseur prêt, la création de compte est fermée.
 */

export const FOURNISSEURS_SMS = {
  // En local (npm run dev, DEV=1) : rien n'est envoyé, le code est renvoyé à l'app pour pouvoir tester.
  simulation: {
    pret: true,
    async envoyer(numero, texte) { console.log("[SMS simulé] " + numero.slice(0, 4) + "… : " + texte); return { ok: true }; }
  },

  // Fournisseur réel À BRANCHER (par ex. Africa's Talking, Twilio, Orange SMS API) : clé posée avec
  // « npx wrangler secret put SMS_CLE », puis un fetch vers son API dans envoyer(). Passer pret à true une fois testé.
  // Prévoir un nom d'expéditeur « Tchip » (à déclarer chez le fournisseur, parfois pays par pays).
  africastalking: {
    pret: false,
    async envoyer() { throw new Error("Fournisseur SMS pas encore branché (compte et clé attendus)."); }
  }
};

export function fournisseurSms(env) {
  const nom = String(env.SMS || "");
  if (nom === "simulation" && env.DEV !== "1") return null; // jamais de SMS simulé en ligne
  const f = Object.prototype.hasOwnProperty.call(FOURNISSEURS_SMS, nom) ? FOURNISSEURS_SMS[nom] : null;
  return f && f.pret ? f : null;
}

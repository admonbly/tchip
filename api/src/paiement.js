/* Tchip+ — fournisseurs de paiement (le site seulement : jamais dans les apps des stores).
 *
 * Chaque fournisseur sait :
 *   creer(commande, env, origine)  → { url } : la page où la personne paie ;
 *   lireNotification(requete, env) → la confirmation envoyée par le fournisseur à /plus/notification,
 *                                    AUTHENTIFIÉE (signature) : { ref, payee, montantCentimes?, devise? },
 *                                    { ignorer: true } pour un événement sans intérêt ici,
 *                                    ou null si la preuve manque (jamais de Tchip+ gratuit).
 *   methodes                       : les moyens de paiement proposés à l'écran.
 * Le fournisseur actif se choisit avec la variable PAIEMENT. Sans fournisseur prêt, le site n'affiche aucun pass.
 */

const METHODES_MOBILE_MONEY = ["wave", "orange", "mtn", "moov", "djamo"];

export const FOURNISSEURS = {
  // Pour essayer tout le parcours en local (npm run dev, DEV=1) : une fausse page de paiement, servie par le Worker.
  simulation: {
    pret: () => true,
    methodes: METHODES_MOBILE_MONEY,
    async creer(commande, env, origine) {
      // en local, wrangler annonce l'adresse de production : ORIGINE_API (dans .dev.vars) donne la vraie
      return { url: (env.ORIGINE_API || origine) + "/plus/simulation?ref=" + encodeURIComponent(commande.ref) };
    },
    async lireNotification() { return null; } // la simulation confirme directement (voir index.js)
  },

  // Jèko (Côte d'Ivoire, mobile money) : « Jèko Checkout » en mode redirect.
  // Documentation : https://developer.jeko.africa/docs/payments/checkout et /docs/webhooks/introduction.
  // Secrets (npx wrangler secret put …) : JEKO_API_KEY, JEKO_API_KEY_ID, JEKO_STORE_ID, JEKO_WEBHOOK_SECRET
  // (le secret du webhook se lit dans le Dashboard Jèko, où l'on déclare l'URL https://api.tchip.app/plus/notification).
  jeko: {
    pret: (env) => !!(env.JEKO_API_KEY && env.JEKO_API_KEY_ID && env.JEKO_STORE_ID && env.JEKO_WEBHOOK_SECRET),
    methodes: METHODES_MOBILE_MONEY,
    async creer(commande, env) {
      const retour = env.RETOUR_URL || "https://tchip.app/?plus=retour";
      const r = await fetch("https://api.jeko.africa/partner_api/payment_requests", {
        method: "POST",
        headers: { "X-API-KEY": env.JEKO_API_KEY, "X-API-KEY-ID": env.JEKO_API_KEY_ID, "Content-Type": "application/json" },
        body: JSON.stringify({
          storeId: env.JEKO_STORE_ID,
          amountCents: commande.offre.prix * 100,  // montants en centimes, multiples de 100 (100 F CFA au minimum)
          currency: commande.offre.devise,
          reference: commande.ref,                // revient dans le webhook : c'est ce qui relie le paiement à la commande
          paymentDetails: {
            type: "redirect",
            data: { paymentMethod: commande.methode, successUrl: retour, errorUrl: retour.replace("plus=retour", "plus=echec") }
          }
        })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !/^https:\/\//.test(d.redirectUrl || "")) {
        throw new Error("Jèko payment_requests " + r.status + " : " + JSON.stringify(d).slice(0, 300));
      }
      return { url: d.redirectUrl };
    },
    async lireNotification(requete, env) {
      const brut = await requete.text(); // la signature porte sur le corps BRUT : ne rien parser avant
      if (!(await signatureValide(brut, requete.headers.get("Jeko-Signature"), env.JEKO_WEBHOOK_SECRET))) return null;
      // Un paiement qui échoue n'envoie pas d'événement ; les autres événements (transferts, escrow…) ne nous concernent pas.
      if (requete.headers.get("Jeko-Event") !== "TRANSACTION_COMPLETED") return { ignorer: true };
      let t;
      try { t = JSON.parse(brut); } catch (e) { return null; }
      if (!t || t.transactionType !== "payment") return { ignorer: true };
      const ref = t.transactionDetails && t.transactionDetails.reference;
      if (!ref) return { ignorer: true }; // paiement qui ne vient pas d'une commande Tchip+
      return { ref, payee: t.status === "success", montantCentimes: t.amount && t.amount.amount, devise: t.amount && t.amount.currency };
    }
  }
};

// Jeko-Signature = HMAC-SHA-256 du corps brut, en hexadécimal ; comparaison en temps constant.
export async function signatureValide(brut, signature, secret) {
  if (!secret || !signature) return false;
  const cle = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const attendu = Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", cle, new TextEncoder().encode(brut))), (b) => b.toString(16).padStart(2, "0")).join("");
  const recu = String(signature).trim().toLowerCase();
  if (recu.length !== attendu.length) return false;
  let diff = 0;
  for (let i = 0; i < attendu.length; i++) diff |= attendu.charCodeAt(i) ^ recu.charCodeAt(i);
  return diff === 0;
}

export function fournisseur(env) {
  const nom = String(env.PAIEMENT || "");
  if (nom === "simulation" && env.DEV !== "1") return null; // jamais de paiement simulé en ligne
  const f = Object.prototype.hasOwnProperty.call(FOURNISSEURS, nom) ? FOURNISSEURS[nom] : null;
  return f && f.pret(env) ? f : null; // clés absentes = pas de vente
}

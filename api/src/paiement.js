/* Tchip+ — fournisseurs de paiement (le site seulement : jamais dans les apps des stores).
 *
 * Chaque fournisseur sait :
 *   creer(commande, env)          → { url } : la page où la personne paie (mobile money, carte, PayPal…) ;
 *   lireNotification(requete, env) → { ref, payee, montant?, devise? } | null : la confirmation envoyée par le
 *                                    fournisseur à /plus/notification, AUTHENTIFIÉE (signature, ou revérification
 *                                    auprès de son API). Sans preuve, on renvoie null : jamais de Tchip+ gratuit.
 * Le fournisseur actif se choisit avec la variable PAIEMENT. Sans fournisseur, le site n'affiche aucun pass.
 */

export const FOURNISSEURS = {
  // Pour essayer tout le parcours en local (npm run dev, DEV=1) : une fausse page de paiement, servie par le Worker.
  simulation: {
    pret: true,
    async creer(commande, env, origine) {
      // en local, wrangler annonce l'adresse de production : ORIGINE_API (dans .dev.vars) donne la vraie
      return { url: (env.ORIGINE_API || origine) + "/plus/simulation?ref=" + encodeURIComponent(commande.ref) };
    },
    async lireNotification() { return null; } // la simulation confirme directement (voir index.js)
  },

  // SasPay (mobile money, cartes) : À BRANCHER avec leur documentation d'API et les clés du compte marchand.
  // À faire : creer() appelle leur API de lien de paiement (montant, devise, référence = commande.ref,
  // retour = env.RETOUR_URL, notification = https://api.tchip.app/plus/notification) et renvoie l'URL ;
  // lireNotification() vérifie la signature (secret SASPAY_SECRET, posé avec « wrangler secret put »)
  // ou redemande le statut de la transaction à leur API, puis renvoie { ref, payee, montant, devise }.
  saspay: {
    pret: false, // passe à true une fois creer() et lireNotification() écrits et testés
    async creer() { throw new Error("SasPay n'est pas encore branché (documentation de l'API et clés du compte marchand attendues)."); },
    async lireNotification() { return null; }
  }
};

export function fournisseur(env) {
  const nom = String(env.PAIEMENT || "");
  if (nom === "simulation" && env.DEV !== "1") return null; // jamais de paiement simulé en ligne
  const f = Object.prototype.hasOwnProperty.call(FOURNISSEURS, nom) ? FOURNISSEURS[nom] : null;
  return f && f.pret ? f : null; // un fournisseur pas encore branché = pas de vente
}

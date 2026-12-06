/* Tchip — envoi des e-mails du compte (lien d'activation, lien de nouveau mot de passe).
 *
 * Chaque fournisseur sait : envoyer({ a, sujet, texte, html }, env) → lève une erreur en cas d'échec.
 * L'adresse n'est utilisée que le temps de l'envoi : elle n'est jamais enregistrée en clair.
 * Le fournisseur actif se choisit avec la variable EMAIL. Sans fournisseur prêt, la création de compte est fermée.
 */

export const FOURNISSEURS_EMAIL = {
  // En local (npm run dev, DEV=1) : rien n'est envoyé ; le lien est renvoyé à l'app pour pouvoir tester.
  simulation: {
    pret: () => true,
    async envoyer(m) { console.log("[e-mail simulé] " + m.a.replace(/^(.).*@/, "$1…@") + " : " + m.sujet); }
  },

  // Resend (resend.com, gratuit jusqu'à 3 000 e-mails par mois) : domaine tchip.app vérifié chez Resend
  // (3 enregistrements DNS à ajouter dans Cloudflare), puis « npx wrangler secret put RESEND_CLE ».
  resend: {
    pret: (env) => !!env.RESEND_CLE,
    async envoyer(m, env) {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "Authorization": "Bearer " + env.RESEND_CLE, "Content-Type": "application/json" },
        body: JSON.stringify({ from: env.EMAIL_EXPEDITEUR || "Tchip <compte@tchip.app>", to: [m.a], subject: m.sujet, text: m.texte, html: m.html })
      });
      if (!r.ok) throw new Error("Resend " + r.status + " : " + (await r.text().catch(() => "")).slice(0, 200));
    }
  }
};

export function fournisseurEmail(env) {
  const nom = String(env.EMAIL || "");
  if (nom === "simulation" && env.DEV !== "1") return null; // jamais d'e-mail simulé en ligne
  const f = Object.prototype.hasOwnProperty.call(FOURNISSEURS_EMAIL, nom) ? FOURNISSEURS_EMAIL[nom] : null;
  return f && f.pret(env) ? f : null;
}

// Les deux e-mails du compte, en français et en anglais. lien : https://tchip.app/?verifier=… ou ?reinitialiser=…
export function messageCompte(but, lien, pseudo, langue) {
  const en = langue === "en";
  const echapper = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const activation = but === "activation";
  const sujet = activation ? (en ? "Activate your Tchip account" : "Active ton compte Tchip") : (en ? "Choose a new Tchip password" : "Choisis un nouveau mot de passe Tchip");
  const phrase = activation
    ? (en ? "Tap the button to activate your account. The link is valid for 24 hours." : "Touche le bouton pour activer ton compte. Le lien vaut 24 heures.")
    : (en ? "Tap the button to choose a new password. The link is valid for 24 hours." : "Touche le bouton pour choisir un nouveau mot de passe. Le lien vaut 24 heures.");
  const bouton = activation ? (en ? "Activate my account" : "Activer mon compte") : (en ? "New password" : "Nouveau mot de passe");
  const ignorer = en ? "If you didn't ask for this, ignore this e-mail: nothing will change." : "Si ce n'est pas toi, ignore cet e-mail : rien ne changera.";
  const bonjour = (en ? "Hi " : "Salut ") + (pseudo || "") + " !";
  return {
    sujet,
    texte: bonjour + "\n\n" + phrase + "\n" + lien + "\n\n" + ignorer + "\n\nTchip",
    html: '<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;color:#1D1B4F">' +
      "<p>" + echapper(bonjour) + "</p><p>" + echapper(phrase) + "</p>" +
      '<p><a href="' + echapper(lien) + '" style="display:inline-block;padding:12px 22px;background:#FF4D2E;color:#1D1B4F;border-radius:999px;font-weight:800;text-decoration:none">' + echapper(bouton) + "</a></p>" +
      '<p style="color:#5A5778;font-size:14px">' + echapper(ignorer) + "</p><p>Tchip</p></div>"
  };
}

# API des propositions (Cloudflare)

Les joueurs proposent des expressions **sans compte** et **sans rien rendre public**. Les propositions arrivent dans une base de données que l'équipe lit directement.

- **`api.tchip.app`** — reçoit les propositions (`POST /propositions`). En place :
  - seules les origines autorisées (le site et les apps) peuvent envoyer ;
  - **Turnstile** vérifie que c'est un humain ;
  - un champ piège attrape les robots ;
  - au plus 5 envois par heure et 20 par jour par appareil, et 500 par jour au total ;
  - tout est revérifié côté serveur (`src/regles.js`).
  - (Le serveur sait aussi recevoir une voix jointe — 1 Mo max, avec accord — mais l'app ne propose plus ce champ ; la table `voix` reste donc vide. Code gardé si on veut le réactiver.)
- **Base D1 `tchip-propositions`** — dans l'Union européenne (`jurisdiction: eu`). L'adresse IP n'est jamais gardée, seulement une empreinte qui change chaque jour. Chaque nuit, les refus de plus de 90 jours et les compteurs anti-abus de plus de 2 jours sont effacés (tâche cron ; voir plus bas).
- **Pas de page de tri en ligne.** On lit la base directement (dashboard, `wrangler`, ou l'API D1 depuis un agent). Le code d'une page de tri humaine reste dans `src/admin.js` : pour l'activer un jour, remettre la route `admin.tchip.app` dans `wrangler.toml`, remplir `ACCESS_EQUIPE` / `ACCESS_AUD` et protéger le sous-domaine par Cloudflare Access.

## État : en ligne

- Worker **`tchip-api`** déployé, domaine **`api.tchip.app`**.
- Base **`tchip-propositions`** (UE), tables créées.
- Secrets posés : `TURNSTILE_SECRET`, `SEL`. Clé publique Turnstile dans `app.js` (`TURNSTILE_CLE`).
- **Reste à faire une fois** : la tâche de nuit (purge) attend un sous-domaine *workers.dev*. Ouvre une fois le menu **Workers & Pages** du dashboard Cloudflare (il se crée tout seul), puis `npm run deployer` : le cron s'activera.

| Fichier | Rôle |
|---|---|
| `src/index.js` | le Worker : réception, anti-abus, Turnstile, purge (et page de tri optionnelle) |
| `src/regles.js` | règles des propositions et brouillon à coller (testés par `npm test` à la racine) |
| `src/admin.js` | page de tri humaine, optionnelle (désactivée tant que la route `admin.` n'est pas remise) |
| `schema.sql` | les tables : propositions, voix, limites |
| `wrangler.toml` | configuration : domaine, base, tâche de nuit |

## Lire les propositions

L'identifiant de la base est dans `wrangler.toml` (`database_id`) ; celui du compte se lit dans le dashboard Cloudflare (ni l'un ni l'autre n'est un secret, mais ils n'ont rien à faire ailleurs que là).

- **Dashboard** : Cloudflare › Storage & Databases › D1 › `tchip-propositions` › *Console*.
- **En ligne de commande** :
  ```bash
  cd api
  npx wrangler d1 execute tchip-propositions --remote --command "SELECT id, cree, statut, expression, pays, pseudo, voix FROM propositions WHERE statut='nouvelle' ORDER BY cree DESC"
  ```
- **Pour un agent** : créer un jeton d'API Cloudflare limité à **D1 (lecture, ou lecture/écriture)**, puis appeler l'API D1 :
  `POST https://api.cloudflare.com/client/v4/accounts/<account_id>/d1/database/<database_id>/query` avec `{"sql": "SELECT …"}`.
- `src/regles.js` → `brouillonEntree(proposition)` fabrique l'entrée à coller dans `data/expressions.js` (et le squelette anglais).

Statuts : `nouvelle` → `relecture` → `acceptee` / `refusee`. Mettre à jour la colonne `statut` quand une proposition est traitée ; les refus s'effacent au bout de 90 jours.

## Tchip+ et compte

Le même Worker vend les pass Tchip+ du **site** et gère le **compte facultatif**. Tant que les réglages et les secrets ne sont pas posés, tout reste fermé : le site n'affiche aucun pass et la création de compte répond que les e-mails ne sont pas ouverts.

| Fichier | Rôle |
|---|---|
| `src/plus.js` | règles Tchip+ : codes d'activation, offres, prolongation, contrôle du paiement (testées par `npm test`) |
| `src/paiement.js` | fournisseurs de paiement : `simulation` (local) et `jeko` (Jèko Checkout, mobile money) |
| `src/compte.js` | règles du compte : pseudo, e-mail, mot de passe (PBKDF2), jetons des liens (testées) |
| `src/email.js` | e-mails du compte : `simulation` (local) et `resend` |

**Parcours d'achat (site seulement)** : la page Tchip+ lit `/plus/offres`. La personne choisit un pass, puis son moyen de paiement (Wave, Orange Money, MTN, Moov, Djamo). `/plus/commande` crée une demande de paiement Jèko (`reference` = notre commande) et renvoie sa page. Jèko confirme le paiement à `/plus/notification` (événement `TRANSACTION_COMPLETED`, signé `Jeko-Signature`), le serveur crée un code d'activation `TCHIP-XXXX-XXXX-XXXX` (ou prolonge celui de l'appareil), et la personne revient sur `RETOUR_URL` : Tchip+ s'active tout seul. Paiement raté : retour sur `?plus=echec`. Le code (ou le lien `https://tchip.app/?activer=CODE`) active jusqu'à 3 appareils.

Jèko ne prend que le mobile money (Côte d'Ivoire). Frais : 1,5 % par paiement, 1,5 % pour reverser vers un compte mobile money. Pas de carte bancaire : pour la diaspora, ce sera l'achat intégré des apps (à faire).

**Compte** : un pseudo (jamais de nom ni de prénom), une adresse e-mail activée par un lien, un mot de passe. Il relie Tchip+ au compte : sur un nouveau téléphone, il suffit de se connecter. Mot de passe oublié : lien par e-mail. L'adresse n'est jamais stockée en clair (empreinte salée), le mot de passe non plus (PBKDF2).

**Pour ouvrir en ligne, dans l'ordre :**
1. Ajouter les tables : `npm run base:distante` (le schéma ne fait qu'ajouter ce qui manque).
2. **Jèko** : vérifier que l'accès à l'API est activé sur le compte (Dashboard › conformité). Créer un magasin « Tchip » et une clé API, déclarer le webhook `https://api.tchip.app/plus/notification` (abonnement magasin), puis poser les secrets : `npx wrangler secret put JEKO_API_KEY`, `JEKO_API_KEY_ID`, `JEKO_STORE_ID`, `JEKO_WEBHOOK_SECRET`. Remplir `PAIEMENT = "jeko"`, `PLUS_OFFRES` (les prix) et `RETOUR_URL` dans `wrangler.toml`.
3. **Première vraie transaction** (Jèko n'a pas d'environnement de test) : acheter le plus petit pass avec son propre téléphone, vérifier dans les journaux que la notification arrive et que le montant reçu correspond (unité attendue : centimes).
4. **E-mails** : créer un compte Resend, y ajouter le domaine `tchip.app` (3 enregistrements DNS à copier dans Cloudflare ; la réception de `contact@tchip.app` n'est pas touchée), poser `npx wrangler secret put RESEND_CLE`, remplir `EMAIL = "resend"`. Puis passer `COMPTE_OUVERT` à `true` dans `app.js` pour montrer « Mon compte ».
5. **Offre Workers** : le hachage des mots de passe (PBKDF2, 100 000 tours) demande plus que les 10 ms de calcul de l'offre gratuite. Passer à l'offre Workers payante, ou baisser `PBKDF2_ITERATIONS` (moins sûr).
6. `npm run deployer`.

**Essayer en local** : `.dev.vars.exemple` active le paiement et les e-mails simulés (`PAIEMENT=simulation`, `EMAIL=simulation`) ; le lien de l'e-mail s'affiche dans l'app. Puis ouvrir `http://localhost:8000/?api=http://127.0.0.1:8787`.

## Mettre à jour le Worker

Après une modification de `src/` ou `wrangler.toml` :
```bash
cd api && npm run deployer
```

## Essayer en local

```bash
cp .dev.vars.exemple .dev.vars
npm run base:locale
npm run dev
```
Puis, depuis la racine, `npm run serve`, et ouvre `http://localhost:8000/?api=http://127.0.0.1:8787`. En local, Turnstile utilise les clés de test officielles (tout passe) et la page de tri est accessible sur `http://127.0.0.1:8787/admin/` sans Access.

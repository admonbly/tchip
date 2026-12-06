-- Tchip — base des propositions (Cloudflare D1, SQLite).
-- Rien de public : seul l'admin (admin.tchip.app, protégé par Cloudflare Access) lit ces tables.

CREATE TABLE IF NOT EXISTS propositions (
  id          TEXT PRIMARY KEY,             -- identifiant aléatoire
  cree        INTEGER NOT NULL,             -- date d'envoi (ms)
  maj         INTEGER NOT NULL,             -- dernière modification (ms)
  statut      TEXT NOT NULL DEFAULT 'nouvelle', -- nouvelle | relecture | acceptee | refusee
  expression  TEXT NOT NULL,
  pays        TEXT NOT NULL,                -- code de TCHIP_PAYS, ou AUTRE
  lieu        TEXT NOT NULL DEFAULT '',
  sens        TEXT NOT NULL,                -- JSON : [{ "sens": "...", "ou": "..." }]
  exemple     TEXT NOT NULL DEFAULT '',
  pseudo      TEXT NOT NULL DEFAULT '',
  langue      TEXT NOT NULL DEFAULT 'fr',   -- langue de l'app au moment de l'envoi
  voix        INTEGER NOT NULL DEFAULT 0,   -- 1 si une voix est jointe (table voix)
  note        TEXT NOT NULL DEFAULT ''      -- note de l'admin (relecteur, décision…)
);
CREATE INDEX IF NOT EXISTS propositions_statut ON propositions (statut, cree);

-- Voix jointes : gardées à part, servies seulement à l'admin, publiées seulement avec l'accord donné à l'envoi.
CREATE TABLE IF NOT EXISTS voix (
  proposition TEXT PRIMARY KEY REFERENCES propositions(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,                -- audio/mp4, audio/mpeg…
  donnees     BLOB NOT NULL,                -- 1 Mo au plus
  accord      INTEGER NOT NULL              -- 1 : la personne accepte que sa voix soit publiée, créditée
);

-- Anti-abus : nombre d'envois par appareil et par heure. L'adresse IP n'est jamais gardée :
-- seulement une empreinte qui change chaque jour, effacée au bout de 2 jours.
CREATE TABLE IF NOT EXISTS limites (
  cle    TEXT PRIMARY KEY,                  -- empreinte du jour + heure
  compte INTEGER NOT NULL,
  cree   INTEGER NOT NULL
);

-- Tchip+ (pass du site). Aucune donnée personnelle : l'appareil n'est connu que par une empreinte salée
-- de son identifiant anonyme ; ce que la personne donne pour payer (numéro mobile money, carte) reste chez le fournisseur.
CREATE TABLE IF NOT EXISTS plus_commandes (
  ref      TEXT PRIMARY KEY,                  -- référence envoyée au fournisseur de paiement
  appareil TEXT NOT NULL,                     -- empreinte de l'appareil qui paie
  pass     TEXT NOT NULL,                     -- id du pass (PLUS_OFFRES)
  jours    INTEGER NOT NULL,
  montant  INTEGER NOT NULL,
  devise   TEXT NOT NULL,
  statut   TEXT NOT NULL DEFAULT 'attente',   -- attente | payee | echec
  cree     INTEGER NOT NULL,
  payee    INTEGER,
  code     TEXT                               -- code d'activation créé ou prolongé
);
CREATE INDEX IF NOT EXISTS plus_commandes_statut ON plus_commandes (statut, cree);

-- Un code d'activation = un abonnement, jusqu'à sa date de fin.
CREATE TABLE IF NOT EXISTS plus_codes (
  code     TEXT PRIMARY KEY,                  -- TCHIP-XXXX-XXXX-XXXX
  fin      INTEGER NOT NULL,                  -- date de fin (ms)
  cree     INTEGER NOT NULL,
  commande TEXT                               -- première commande
);

-- Les appareils rattachés à un code (3 au plus par code).
CREATE TABLE IF NOT EXISTS plus_appareils (
  appareil TEXT PRIMARY KEY,                  -- empreinte de l'identifiant anonyme de l'appareil
  code     TEXT NOT NULL REFERENCES plus_codes(code),
  maj      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS plus_appareils_code ON plus_appareils (code);

-- Compte (facultatif) : pour retrouver son Tchip+ sur un nouveau téléphone. Un pseudo, jamais de nom ni de prénom.
-- Aucune adresse e-mail en clair : seulement une empreinte salée ; les e-mails partent vers l'adresse que la personne vient de taper.
CREATE TABLE IF NOT EXISTS comptes (
  id           TEXT PRIMARY KEY,
  pseudo       TEXT NOT NULL,
  email        TEXT NOT NULL UNIQUE,          -- empreinte salée de l'adresse (en minuscules)
  mot_de_passe TEXT NOT NULL,                 -- pbkdf2$itérations$sel$empreinte
  verifie      INTEGER NOT NULL DEFAULT 0,    -- 1 une fois le lien d'activation ouvert
  code         TEXT,                          -- code d'activation Tchip+ rattaché au compte
  cree         INTEGER NOT NULL,
  maj          INTEGER NOT NULL
);

-- Liens envoyés par e-mail (activation, nouveau mot de passe) : empreinte du jeton, 24 heures, un seul usage.
CREATE TABLE IF NOT EXISTS comptes_liens (
  jeton  TEXT PRIMARY KEY,
  compte TEXT NOT NULL REFERENCES comptes(id),
  but    TEXT NOT NULL,                       -- activation | motdepasse
  expire INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS comptes_liens_compte ON comptes_liens (compte, but);

-- Sessions : seulement l'empreinte du jeton (le jeton lui-même reste dans l'app).
CREATE TABLE IF NOT EXISTS sessions (
  jeton  TEXT PRIMARY KEY,
  compte TEXT NOT NULL REFERENCES comptes(id),
  cree   INTEGER NOT NULL,
  vu     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_compte ON sessions (compte);

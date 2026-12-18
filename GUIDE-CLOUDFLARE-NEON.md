# 🚀 Guide de mise en ligne — TradeArena sur Cloudflare Pages + Neon

Ce guide vous emmène **de zéro à un site en ligne**. Les étapes sont à suivre dans l'ordre. Comptez **45 à 90 minutes** la première fois.

> 💡 **À savoir avant de commencer**
> - Vous pouvez tester le site **sans rien installer** : ouvrez `public/index.html` dans votre navigateur. C'est le **mode démo** : les données restent dans le navigateur, et le code de connexion s'affiche à l'écran.
> - Une fois en ligne, le site passe **tout seul** en mode serveur : base Neon, e-mails, captures dans R2. Aucune ligne de code à modifier.

---

## Sommaire

0. [Comment ça marche (architecture)](#0-comment-ça-marche)
1. [Ce dont vous avez besoin](#1-ce-dont-vous-avez-besoin)
2. [Créer la base Neon](#2-créer-la-base-neon)
3. [Créer les tables (schema.sql)](#3-créer-les-tables)
4. [Récupérer la chaîne de connexion](#4-récupérer-la-chaîne-de-connexion-database_url)
5. [Cloudflare : compte + stockage R2 des captures](#5-cloudflare--compte-et-stockage-r2)
6. [E-mails des codes de connexion (Resend ou Brevo)](#6-e-mails-des-codes-de-connexion)
7. [Cours réels du bandeau (Twelve Data, CoinGecko)](#7-cours-réels-du-bandeau)
8. [Déployer sur Cloudflare Pages](#8-déployer-sur-cloudflare-pages)
9. [Configurer les variables et secrets](#9-variables-et-secrets)
10. [Premier lancement et vérification](#10-premier-lancement-et-vérification)
11. [Nom de domaine personnalisé](#11-nom-de-domaine-personnalisé)
12. [Développement sur votre PC](#12-développement-sur-votre-pc)
13. [Coûts et limites gratuites](#13-coûts-et-limites-gratuites)
14. [Sécurité : les règles à respecter](#14-sécurité)
15. [Dépannage](#15-dépannage)

---

## 0. Comment ça marche

```
 Navigateur (PC / mobile)
        │  pages HTML/CSS/JS (dossier public/) ─────────── gratuit et illimité
        │  appels /api/...                                  │
        ▼                                                   │
 ┌────────────────────── Cloudflare Pages ──────────────────┴──┐
 │  public/            → fichiers du site                      │
 │  functions/api/     → API (Pages Functions = Workers)        │
 │  src/               → code serveur (règles d'accès, auth…)   │
 └──────┬──────────────────┬─────────────────┬──────────────────┘
        │ SQL (HTTPS)      │ captures         │ e-mails / cours
        ▼                  ▼                  ▼
   Neon PostgreSQL    Cloudflare R2     Resend/Brevo · CoinGecko · BCE · Twelve Data
```

| Dossier / fichier | Rôle |
|---|---|
| `public/` | Le site : `index.html` (public), `trader.html` (espace trader + admin), CSS, JS |
| `functions/api/[[route]].js` | Point d'entrée de l'API : toutes les adresses `/api/...` |
| `src/router.js` | Aiguillage des routes de l'API |
| `src/auth.js` | Connexion sans mot de passe : codes e-mail et sessions |
| `src/rules.js` | **Règles d'accès** : qui peut créer, modifier ou supprimer quoi |
| `src/bootstrap.js` | Données envoyées à chaque visiteur, selon ses droits |
| `src/quotes.js` | Cours réels du bandeau |
| `src/ingest.js` | Webhook d'import automatique (MetaTrader, TradingView…) |
| `src/images.js` | Captures d'écran dans R2 |
| `db/schema.sql` | Création des tables Neon |
| `wrangler.toml` | Configuration Cloudflare (dossier publié, liaison R2, variables) |
| `.dev.vars.example` | Modèle des secrets pour travailler en local |

**Pourquoi une API au milieu ?** La chaîne de connexion Neon donne **tous les droits** sur la base. Elle ne doit **jamais** se trouver dans le navigateur. Le navigateur parle donc à l'API Cloudflare. C'est l'API qui vérifie les droits (`src/rules.js`) puis interroge Neon.

**« Temps réel »** : chaque onglet ouvert interroge `/api/version` toutes les 30 secondes. Ce compteur augmente à chaque modification. S'il a changé, l'onglet recharge les données, et les pages se mettent à jour sans rechargement complet.

---

## 1. Ce dont vous avez besoin

| Élément | Obligatoire ? | Prix |
|---|---|---|
| Compte **Neon** (neon.com) | ✅ | Gratuit |
| Compte **Cloudflare** (dash.cloudflare.com) | ✅ | Gratuit |
| Compte **Resend** *ou* **Brevo** (envoi des codes) | ✅ pour un vrai site | Gratuit |
| **Nom de domaine** (ex. `tradearena.com`) | Fortement conseillé : il est requis pour envoyer des e-mails à n'importe qui avec Resend | ≈ 10 à 15 $/an |
| Compte **GitHub** (déploiement automatique) | Conseillé | Gratuit |
| **Node.js LTS** (nodejs.org) | Seulement pour la méthode « en ligne de commande » ou le travail en local | Gratuit |
| Clé **Twelve Data** (or, indices, actions) | Facultatif | Gratuit (800 crédits/jour) |

---

## 2. Créer la base Neon

1. Allez sur **https://neon.com** → **Sign up**. Vous pouvez vous inscrire avec GitHub ou Google.
2. Cliquez **Create project** :
   - **Project name** : `tradearena`
   - **Postgres version** : la plus récente proposée (17 ou plus)
   - **Region** : choisissez la plus proche de vos utilisateurs :
     - Afrique de l'Ouest et Europe → **AWS Europe (Frankfurt)** `eu-central-1`
     - Amérique → `us-east-1`
   - **Database name** : laissez `neondb`
3. Validez. Le projet est prêt en quelques secondes.

> 💡 **Branches Neon** : Neon permet de créer une copie instantanée de la base, appelée « branche ». Créez une branche `dev` pour vos essais en local (étape 12). Vous éviterez ainsi d'abîmer les vraies données.

---

## 3. Créer les tables

1. Dans Neon, menu de gauche → **SQL Editor**.
2. Vérifiez en haut que la branche est **main** et la base **neondb**.
3. Ouvrez le fichier `db/schema.sql` du projet avec le Bloc-notes ou VS Code. Copiez **tout** son contenu et collez-le dans l'éditeur.
4. Cliquez **Run**.
5. Le résultat affiche la liste des 13 tables :
   `announcements, battles, cashflows, comments, courses, logs, meta, otp_requests, otps, sessions, settings, trades, users`.

✅ Le script est **ré-exécutable** : le relancer ne supprime aucune donnée. Il complète seulement ce qui manque.

---

## 4. Récupérer la chaîne de connexion (`DATABASE_URL`)

1. Dans Neon : tableau de bord du projet → bouton **Connect** (en haut à droite).
2. Choisissez Branch `main`, Database `neondb`, Role `neondb_owner`.
3. Activez **Connection pooling** : l'adresse contient alors `-pooler`.
4. Copiez la chaîne. Elle ressemble à :
   ```
   postgresql://neondb_owner:XXXXXXXX@ep-cool-name-123456-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require
   ```
5. Gardez-la de côté (dans un gestionnaire de mots de passe). **C'est un secret** : ne la collez jamais dans un fichier du dossier `public/`, ni sur GitHub.

---

## 5. Cloudflare : compte et stockage R2

### 5.1 Compte
Créez un compte sur **https://dash.cloudflare.com/sign-up** et confirmez votre e-mail.

### 5.2 Activer R2 et créer le « bucket » des captures
1. Menu de gauche → **R2 Object Storage**.
2. Cloudflare peut demander d'**ajouter un moyen de paiement** pour activer R2. Aucun débit n'a lieu tant que vous restez dans les limites gratuites (voir [§13](#13-coûts-et-limites-gratuites)).
3. **Create bucket** → nom : `tradearena-images`. Gardez exactement ce nom : il est utilisé dans `wrangler.toml`. Location : Automatic. → **Create bucket**.
4. **Ne rendez pas le bucket public.** Les images sont servies par l'API (`/api/images/...`).

Le lien entre le site et le bucket, appelé **liaison** (binding), est déjà écrit dans `wrangler.toml` :
```toml
[[r2_buckets]]
binding = "IMAGES"
bucket_name = "tradearena-images"
```

---

## 6. E-mails des codes de connexion

La connexion se fait **sans mot de passe** : l'utilisateur reçoit un code à 6 chiffres par e-mail. Choisissez **un** des deux services ci-dessous.

### Option A — Resend (conseillé, le plus simple)
1. Créez un compte sur **https://resend.com**.
2. **Domains → Add Domain** → saisissez votre domaine (ex. `tradearena.com`). Resend affiche des enregistrements DNS (MX, TXT SPF, TXT DKIM).
3. Ajoutez ces enregistrements chez votre registraire, ou dans Cloudflare › votre domaine › **DNS**. Attendez que le statut passe à **Verified** (quelques minutes à quelques heures).
4. **API Keys → Create API Key**. Permission : *Sending access*. Copiez la clé (`re_...`).
5. Notez :
   - `RESEND_API_KEY` = `re_...`
   - `MAIL_FROM` = `TradeArena <connexion@tradearena.com>` (l'adresse doit appartenir au domaine vérifié)

> ⚠️ Sans domaine vérifié, Resend n'envoie qu'à **l'adresse de votre propre compte Resend**. C'est pratique pour tester, mais vos traders ne recevront rien.

### Option B — Brevo (ex-Sendinblue, entreprise française)
1. Créez un compte sur **https://www.brevo.com**.
2. **Expéditeurs, domaines et IP dédiées** → ajoutez et **authentifiez votre domaine** (enregistrements DNS DKIM et DMARC). À défaut, vérifiez au moins une adresse d'expéditeur.
3. **SMTP & API → Clés API → Générer une nouvelle clé**. Copiez-la (`xkeysib-...`).
4. Si Brevo propose de **restreindre les adresses IP autorisées**, **désactivez** cette restriction. Les adresses IP de Cloudflare changent tout le temps.
5. Notez :
   - `BREVO_API_KEY` = `xkeysib-...`
   - `MAIL_FROM` = `TradeArena <connexion@votredomaine.com>` (un expéditeur validé dans Brevo)

### Mode test (sans e-mail)
La variable `OTP_DEV_MODE="true"` affiche le code **à l'écran** au lieu de l'envoyer. Utilisez-la uniquement pour vos premiers tests : **n'importe qui pourrait alors se connecter avec n'importe quelle adresse.** Supprimez-la avant d'ouvrir le site au public.

---

## 7. Cours réels du bandeau

Le bandeau défilant affiche des **cours réels**, rafraîchis toutes les 60 secondes. Aucun prix n'est inventé : un symbole sans cours affiche « — ». Choisissez les symboles dans **Admin › Bandeau** (ex. `BTC/USD, ETH/USD, EUR/USD, USD/XOF, XAU/USD`).

| Type | Exemples | Source | Clé ? | Fraîcheur |
|---|---|---|---|---|
| Cryptos | BTC/USD, ETH/EUR, SOL/USD, BNB, XRP, ADA, DOGE, AVAX, DOT, LTC, TRX, LINK, TON, SHIB… | **CoinGecko** (secours : Binance) | Non | ~1 min, variation sur 24 h |
| Forex | EUR/USD, GBP/USD, USD/JPY, USD/CHF… | **BCE** via Frankfurter | Non | **1 fois par jour ouvré** (~16 h CET) |
| Franc CFA | EUR/XOF, USD/XOF | Parité fixe **1 € = 655,957 XOF** combinée aux taux BCE | Non | quotidienne |
| Or | XAU/USD | Twelve Data, ou sans clé une estimation via le jeton **PAXG** (1 jeton = 1 once d'or) | Facultatif | 10 min / 1 min |
| Indices, actions | US30, NAS100, SPX500, GER40, AAPL, TSLA… | **Twelve Data** | **Oui** | 10 min |
| Forex temps réel | EUR/USD… | Twelve Data, si `FOREX_SOURCE=twelvedata` | **Oui** | 10 min |

**Clé Twelve Data (facultatif)** :
1. Créez un compte sur **https://twelvedata.com** (plan *Basic*, gratuit).
2. Copiez la clé API depuis le tableau de bord.
3. Ajoutez-la dans le secret `TWELVEDATA_API_KEY` (étape 9).

Budget gratuit : 800 crédits/jour, soit 1 crédit par symbole et par appel. Le serveur garde chaque cours **10 minutes** en cache. Un symbole consomme donc environ 144 crédits/jour : comptez **5 symboles Twelve Data maximum** en offre gratuite. Certains indices (DJI, NDX, SPX…) exigent un plan payant : s'ils affichent « — », remplacez-les par des actions ou des ETF.

**Clé CoinGecko (facultatif)** : sans clé, les appels publics peuvent parfois être limités. Une clé *Demo* gratuite (coingecko.com › Developers › API) va dans `COINGECKO_API_KEY`. En cas d'échec de CoinGecko, le serveur passe automatiquement par Binance.

---

## 8. Déployer sur Cloudflare Pages

Deux méthodes. **La méthode A (GitHub) est conseillée** : chaque modification envoyée sur GitHub met le site à jour automatiquement.

> ⚠️ Le **glisser-déposer** de dossier du tableau de bord Cloudflare **ne prend pas en charge l'API** (`functions/`). N'utilisez pas cette méthode : le site resterait en mode démo.

### Méthode A — via GitHub (conseillée)
1. Créez un dépôt **privé** sur GitHub, par exemple `tradearena`.
2. Envoyez-y **tout le dossier du projet** : `public/`, `functions/`, `src/`, `db/`, `package.json`, `wrangler.toml`, `.gitignore`…
   - Avec **GitHub Desktop** : *Add local repository* → *Publish repository*.
   - Ou en ligne de commande :
     ```bash
     git init
     git add .
     git commit -m "TradeArena"
     git branch -M main
     git remote add origin https://github.com/VOTRE-COMPTE/tradearena.git
     git push -u origin main
     ```
   Vérifiez que `.dev.vars` n'est **pas** envoyé. Il est exclu par `.gitignore`.
3. Dans Cloudflare : **Workers & Pages → Create → Pages → Connect to Git**. Autorisez GitHub et choisissez le dépôt.
4. **Paramètres de build** :
   | Champ | Valeur |
   |---|---|
   | Project name | `tradearena` (l'adresse sera `tradearena.pages.dev`) |
   | Production branch | `main` |
   | Framework preset | **None** |
   | Build command | `npm install` |
   | Build output directory | `public` |
   | Root directory | *(vide)* |
5. **Save and Deploy**. Le premier déploiement prend 1 à 2 minutes. Cloudflare lit `wrangler.toml` et branche automatiquement le bucket R2.

### Méthode B — en ligne de commande (Wrangler)
Prérequis : **Node.js LTS** installé (nodejs.org). Ouvrez un terminal dans le dossier du projet :
```bash
npm install                                   # installe le pilote Neon et wrangler
npx wrangler login                            # ouvre le navigateur pour autoriser Wrangler
npx wrangler r2 bucket create tradearena-images   # si pas déjà créé à l'étape 5
npx wrangler pages project create tradearena --production-branch main
npx wrangler pages deploy                     # publie public/ + functions/
```
Pour les mises à jour suivantes, relancez simplement `npx wrangler pages deploy`.

---

## 9. Variables et secrets

### 9.1 Variables simples (dans `wrangler.toml`)
Ouvrez `wrangler.toml` et **mettez votre adresse e-mail** :
```toml
[vars]
ADMIN_EMAILS = "vous@votredomaine.com"            # plusieurs : "a@x.com,b@y.com"
MAIL_FROM = "TradeArena <connexion@votredomaine.com>"
```
- **ADMIN_EMAILS** : ces adresses deviennent **automatiquement administrateurs** dès leur connexion. Le contrôle est fait par le serveur.
- Quand `wrangler.toml` est présent, il fait foi pour ces variables. Modifiez-les **dans le fichier**, puis redéployez (`git push` ou `wrangler pages deploy`).

### 9.2 Secrets (dans le tableau de bord Cloudflare)
**Workers & Pages → tradearena → Settings → Variables and Secrets → Add** → Type **Secret** → environnement **Production**. Ajoutez aussi les secrets à **Preview** si vous utilisez des branches de prévisualisation.

| Nom | Valeur | Obligatoire |
|---|---|---|
| `DATABASE_URL` | chaîne Neon de l'étape 4 | ✅ |
| `RESEND_API_KEY` **ou** `BREVO_API_KEY` | clé de l'étape 6 | ✅ (sauf mode test) |
| `TWELVEDATA_API_KEY` | clé Twelve Data | facultatif |
| `COINGECKO_API_KEY` | clé Demo CoinGecko | facultatif |
| `FOREX_SOURCE` | `twelvedata` pour du Forex en temps réel | facultatif |
| `OTP_DEV_MODE` | `true` **uniquement pour un premier test** | ❌ à retirer ensuite |

En ligne de commande, l'équivalent est :
```bash
npx wrangler pages secret put DATABASE_URL --project-name tradearena
npx wrangler pages secret put RESEND_API_KEY --project-name tradearena
```

> ⚠️ **Les variables ne s'appliquent qu'au déploiement suivant.** Après les avoir ajoutées : **Deployments → … → Retry deployment**, ou faites un nouveau `git push`.

---

## 10. Premier lancement et vérification

1. Ouvrez **`https://tradearena.pages.dev/api/health`**. Vous devez voir :
   ```json
   { "ok": true, "database": "ok", "images": true, "mail": "resend", "mailFrom": true, "admins": 1, "twelveData": false, "coingeckoKey": false }
   ```
   - `database` n'est pas `ok` → voir [Dépannage](#15-dépannage).
   - `images: false` → la liaison R2 est absente (étape 5 / `wrangler.toml`).
   - `mail: "non configuré"` → étape 6 / 9.
2. Ouvrez **`https://tradearena.pages.dev`** puis **Connexion**. Saisissez l'adresse mise dans `ADMIN_EMAILS` et le code reçu par e-mail. Vous arrivez dans l'espace **Administration**.
3. Si vous voulez des exemples, allez dans **Admin › Données › Données de démo** : cinq traders fictifs, leurs trades, des formations et des affrontements. Avant le lancement réel, faites **Tout vider** (les comptes admin sont conservés).
4. Dans **Admin › Réglages**, réglez les inscriptions (ouvertes, avec validation…), le nom du site, etc.
5. Dans **Admin › Bandeau**, choisissez les symboles et les annonces.
6. Testez sur votre **téléphone** : le site s'adapte (menu ☰, fenêtres en plein écran, graphiques tactiles).
7. Si vous aviez mis `OTP_DEV_MODE`, **supprimez-le** et redéployez.

### Saisie automatique (webhook)
Chaque trader trouve dans **Mon espace › Import & API** sa clé personnelle et l'adresse :
```
POST https://tradearena.pages.dev/api/ingest
{ "apiKey": "ta_...", "type": "trade", "symbol": "EUR/USD", "direction": "long", "pnl": 120, "fees": 2 }
{ "apiKey": "ta_...", "type": "balance", "balance": 12450.80 }
```
L'adresse fonctionne avec un EA MetaTrader (`WebRequest`), un cBot cTrader, une alerte TradingView (« Webhook URL ») ou un script Python. Dans MetaTrader, ajoutez l'adresse du site dans *Outils › Options › Expert Advisors › Autoriser WebRequest*.

---

## 11. Nom de domaine personnalisé

1. **Workers & Pages → tradearena → Custom domains → Set up a custom domain**.
2. Saisissez `tradearena.com` (ou `www.tradearena.com`).
3. Si le domaine est déjà géré par Cloudflare, tout est automatique. Sinon, suivez les instructions (CNAME, ou transfert des serveurs DNS vers Cloudflare).
4. Le certificat HTTPS est fourni automatiquement et gratuitement.

Avantages : adresse professionnelle, envoi d'e-mails depuis votre domaine, et **cache des cours plus efficace** (le cache Cloudflare est limité sur les adresses `*.pages.dev`).

Acheter un domaine : **Cloudflare Registrar** (prix coûtant, ≈ 10 $/an pour un `.com`), OVH, Namecheap…

---

## 12. Développement sur votre PC

1. Installez **Node.js LTS**.
2. Dans le dossier du projet :
   ```bash
   npm install
   copy .dev.vars.example .dev.vars      # Windows (macOS/Linux : cp)
   ```
3. Remplissez `.dev.vars`. Conseil : utilisez la chaîne d'une **branche Neon `dev`**, et `OTP_DEV_MODE="true"` pour voir les codes à l'écran.
4. Lancez :
   ```bash
   npx wrangler pages dev
   ```
5. Ouvrez **http://localhost:8788**. R2 est simulé localement par Wrangler.

> Sans Node.js, double-cliquez simplement sur `public/index.html` : le site tourne en **mode démo**. C'est parfait pour travailler le design.

---

## 13. Coûts et limites gratuites

*Chiffres relevés en décembre 2026. Les fournisseurs les modifient régulièrement : vérifiez leurs pages de tarifs avant de vous engager.*

| Service | Offre gratuite | Au-delà |
|---|---|---|
| **Cloudflare Pages** (fichiers du site) | Requêtes et bande passante **illimitées** · 500 déploiements/mois | — |
| **Pages Functions** (l'API) | **100 000 requêtes/jour**, partagées avec Workers · 10 ms de CPU par requête | Workers Paid **5 $/mois** (10 millions de requêtes/mois incluses) |
| **Cloudflare R2** (captures) | 10 Go stockés · 1 M écritures + 10 M lectures/mois · **sortie gratuite** | ≈ 0,015 $/Go/mois |
| **Neon** (base) | Par projet : **100 heures de calcul (CU-h)/mois**, ≈ 0,5 Go de stockage, mise en veille après 5 min d'inactivité | Plan *Launch* à l'usage : ≈ 0,106 $/CU-h, ≈ 0,35 $/Go-mois |
| **Resend** | **3 000 e-mails/mois, 100/jour**, 1 domaine | à partir de 20 $/mois |
| **Brevo** | **300 e-mails/jour** | formules payantes |
| **Twelve Data** | 800 crédits/jour, 8/min | plans payants (indices, temps réel) |
| **CoinGecko** | Demo : ~30 appels/min | — |
| **BCE / Frankfurter** | gratuit, sans clé | — |

### Estimations pour TradeArena
- **Requêtes API** : un visiteur actif génère environ 2 requêtes/minute (vérification des nouveautés, cours). 100 000 requêtes/jour représentent environ **800 heures-visiteur par jour** : largement suffisant pour une communauté de plusieurs centaines de traders.
- **Neon, le point à surveiller** : la base se met en veille après 5 min sans requête. Or les onglets ouverts l'interrogent toutes les 30 s, donc elle reste éveillée tant qu'au moins une personne a le site ouvert. À la taille minimale (0,25 CU), 100 CU-h correspondent à **≈ 400 heures éveillées par mois**, soit environ 13 h/jour.
  - Pour économiser : dans `public/configs.js`, passez `pollSeconds: 30` à `120`, ou à `0` pour désactiver l'actualisation automatique (les données se rechargent alors à chaque visite).
  - Si le site devient très fréquenté, le plan Launch de Neon coûte quelques dollars par mois.
- **Captures** : environ 200 Ko par image compressée. 10 Go représentent environ **50 000 captures**.
- **E-mails** : 1 e-mail par connexion. Les sessions durent 30 jours. 100 e-mails/jour (Resend gratuit) suffisent pour démarrer.

**Total pour démarrer : 0 €/mois**, plus le nom de domaine (≈ 10 à 15 $/an).

---

## 14. Sécurité

- 🔐 **Aucun secret dans `public/`.** `DATABASE_URL` et les clés API sont uniquement dans les secrets Cloudflare, ou dans `.dev.vars` en local (exclu de Git).
- 🛡️ Toutes les écritures passent par `src/rules.js` :
  - un trader ne peut modifier que **ses** trades et **son** profil ;
  - il ne peut ni se promouvoir administrateur, ni masquer ou démasquer un trade modéré ;
  - les formations, les annonces et les réglages sont réservés aux administrateurs.
- 🍪 La session est un **cookie HttpOnly, Secure, SameSite=Lax**, illisible par JavaScript. Les écritures venant d'un autre site sont refusées (protection CSRF).
- 🔢 Les codes de connexion sont stockés **hachés** (SHA-256). Ils expirent après 10 min, avec 5 essais maximum et 5 demandes par heure et par adresse.
- 👁️ Les visiteurs ne reçoivent jamais l'e-mail ni la clé API des autres. Les trades privés ne sont envoyés qu'en **résumé chiffré** (date, symbole, résultat), sans notes ni captures, pour que les classements restent justes.
- 🖼️ Les captures sont vérifiées (vrai fichier JPEG, PNG ou WebP, 5 Mo maximum) et rangées dans un dossier par utilisateur. Leur adresse est aléatoire, mais quiconque la connaît peut afficher l'image : ne publiez pas de captures contenant des informations sensibles (numéro de compte, solde…).
- 💾 Faites régulièrement **Admin › Données › Télécharger la sauvegarde**. Neon propose aussi la restauration à un instant passé (*Restore*), dans la limite de la fenêtre de votre plan.

---

## 15. Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| Le site en ligne affiche les comptes de démo (`alex@demo.local`…) | L'API ne répond pas : déploiement par glisser-déposer, ou `functions/` absent | Déployez via GitHub ou `wrangler pages deploy` (étape 8) |
| « Configuration incomplète : la variable DATABASE_URL… » | Secret absent, ou ajouté sans redéployer | Étape 9, puis **Retry deployment** |
| « Base de données non initialisée » | Tables absentes | Exécutez `db/schema.sql` dans Neon (étape 3) |
| « Connexion à Neon impossible » | Chaîne mal copiée, mot de passe changé | Recopiez la chaîne (bouton *Connect*) |
| « Aucun service d'e-mail configuré » | Ni `RESEND_API_KEY` ni `BREVO_API_KEY` | Étape 6 (ou `OTP_DEV_MODE=true` pour un test) |
| « L'e-mail n'a pas pu être envoyé (resend 403) » | Domaine non vérifié, ou `MAIL_FROM` hors du domaine | Vérifiez le domaine dans Resend, corrigez `MAIL_FROM` |
| « … (brevo 401) » | Clé invalide ou restriction d'IP | Nouvelle clé, désactivez la restriction d'IP |
| Le code n'arrive pas | Courriers indésirables, quota du jour atteint | Vérifiez les spams et le tableau de bord Resend ou Brevo |
| Je ne suis pas admin | E-mail absent de `ADMIN_EMAILS` | Corrigez `wrangler.toml`, redéployez, reconnectez-vous |
| « Stockage des captures non configuré » | Bucket R2 absent ou nom différent | Bucket `tradearena-images` + `wrangler.toml` (étape 5) |
| Le bandeau affiche « — » | Symbole non pris en charge, indice payant, quota atteint | Survolez le symbole pour voir la source. Ouvrez `/api/quotes?symbols=BTC/USD,EUR/USD` pour voir les erreurs |
| Erreur Cloudflare **1027** | Quota gratuit de 100 000 requêtes/jour dépassé | Augmentez `pollSeconds`, ou passez à Workers Paid (5 $/mois) |
| Erreur **1102** (« exceeded resource limits ») | Trop de données à préparer en 10 ms de CPU (très grosse base) | Workers Paid (limite de CPU bien plus haute) |
| Un trader ne voit pas les changements d'un autre | Actualisation toutes les 30 s, ou onglet en arrière-plan | Attendez, ou rechargez la page |

### Outils utiles
- **`/api/health`** : état de la configuration.
- **Workers & Pages → tradearena → Deployments → (dernier) → Functions → Real-time logs** : les erreurs du serveur en direct.
- **Neon → Monitoring** : consommation de calcul et de stockage.
- **Admin › Données › Journal d'activité** : historique des actions.

---

*TradeArena — Cloudflare Pages + Neon PostgreSQL. Bon trading ! 📈*

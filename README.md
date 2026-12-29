# TradeArena — Journal de trading, suivi du capital & arène des traders

Application web en HTML / CSS / JavaScript pur (aucune étape de build pour le site).
- **Hébergement :** Cloudflare Pages.
- **Base de données :** Neon PostgreSQL.
- **Captures d'écran :** Cloudflare R2.

👉 **Mise en ligne pas à pas : [GUIDE-CLOUDFLARE-NEON.md](GUIDE-CLOUDFLARE-NEON.md)**

| Mode | Quand ? | Données |
|---|---|---|
| **Démo** | `public/index.html` ouvert directement, ou API absente | dans le navigateur (localStorage + IndexedDB), exemples créés automatiquement, code de connexion affiché à l'écran |
| **Serveur** | site déployé sur Cloudflare Pages avec `functions/` | Neon (partagé entre tous), codes envoyés par e-mail, captures dans R2 |

Le mode est détecté **automatiquement** (`CONFIG.backend = 'auto'` dans `public/configs.js`).

## 1. Organisation des fichiers

```
boutons/
├── public/                    ← publié tel quel par Cloudflare Pages
│   ├── index.html             site public (en-tête, bandeau, zone dynamique)
│   ├── js.js                  accueil, classement, arène, journaux, profils, formations, connexion
│   ├── trader.html            espace trader (barre latérale + zone dynamique)
│   ├── trader.js              tableau de bord, saisie, journal, capital, import/API, défis, réglages
│   ├── admin.js               interface administrateur
│   ├── configs.js             NOYAU : config, accès API/données, auth, stats, graphiques, bandeau
│   ├── style.css              styles communs + site public (responsive mobile)
│   └── trader.css             styles de l'espace trader / admin
├── functions/api/[[route]].js point d'entrée de l'API (/api/*)
├── src/                       code serveur (non publié)
│   ├── router.js              routes de l'API
│   ├── auth.js                connexion sans mot de passe (codes e-mail, sessions)
│   ├── rules.js               règles d'accès (qui peut écrire quoi)
│   ├── bootstrap.js           données visibles par chaque visiteur
│   ├── db.js                  accès Neon + conversion camelCase ↔ snake_case
│   ├── quotes.js              cours réels du bandeau
│   ├── ingest.js              webhook d'import automatique
│   ├── images.js              captures dans R2
│   └── util.js                outils (cookies, hachage, dates…)
├── db/schema.sql              tables Neon (à exécuter une fois)
├── wrangler.toml              configuration Cloudflare (R2, variables)
├── package.json               dépendance : @neondatabase/serverless
├── .dev.vars.example          modèle des secrets pour le développement local
└── GUIDE-CLOUDFLARE-NEON.md   guide de configuration détaillé
```

Ordre de chargement des scripts : `configs.js`, puis `js.js` (site public) ou `trader.js` suivi de `admin.js` (espace trader).

## 2. Connexion et comptes

La connexion se fait **sans mot de passe** : e-mail → code à 6 chiffres (valable 10 min) → session de 30 jours (cookie sécurisé).
- **En ligne** : le code est envoyé par **Resend** ou **Brevo**. Les adresses listées dans `ADMIN_EMAILS` (`wrangler.toml`) deviennent administrateurs.
- **En mode démo** : le code s'affiche à l'écran. Comptes d'essai :
  - `admin@tradearena.local` (admin) ;
  - `alex@demo.local`, `sarah@demo.local`, `moussa@demo.local`, `julie@demo.local`, `kevin@demo.local`.

## 3. Fonctionnalités

**Site public**
- Accueil avec **course au capital animée** (top 5), tops « progression » et « gestion », derniers trades.
- **Bandeau défilant avec cours RÉELS** :
  - cryptos : CoinGecko / Binance ;
  - Forex : BCE, avec le franc CFA au taux fixe ;
  - or, indices, actions : Twelve Data ;
  - plus les annonces de l'admin.
- **Classement** triable (performance, drawdown, score, réussite, profit factor) par période.
- **Arène** :
  - affrontements à 2 joueurs ou plus ;
  - courbes animées avec bouton « Rejouer » et podium ;
  - trophées : 🚀 meilleure progression, 🛡️ meilleure gestion du capital, 🧊 drawdown le plus faible.
- **Journaux publics** : filtres, captures d'écran, likes, commentaires.
- **Profils publics** : courbe de capital, statistiques, résultats par setup.
- **Formations en ligne** : vidéo YouTube, Vimeo ou MP4, contenu réservé aux membres, suivi de progression.
- Mise à jour **dynamique** sans rechargement : les nouveautés des autres utilisateurs apparaissent en moins de 30 s.

**Espace trader**
- Tableau de bord :
  - indicateurs, courbe capital/performance, **calendrier des P&L** ;
  - **analyse automatique** et objectif de capital.
- Saisie de trade :
  - P&L, **R** et **risque en %** ;
  - émotion, discipline, notes, étiquettes ;
  - **captures d'écran** : glisser-déposer, parcourir ou Ctrl+V.
- Journal filtrable, visibilité public/privé, **export CSV**.
- Suivi du capital : dépôts, retraits, synchronisation du solde.
- Import CSV (MetaTrader, cTrader…), clé API, testeur de webhook.
- Affrontements, réglages (devise USD/EUR/XOF…, confidentialité, thème), suppression du compte.

**Administration**
- Vue d'ensemble, utilisateurs (valider, suspendre, promouvoir, supprimer), modération.
- Formations, affrontements, bandeau (symboles et annonces).
- Réglages (inscriptions, validation, poids du drawdown, maintenance).
- Sauvegarde et restauration, journal d'activité.

**Mobile et PC**
- Mise en page adaptée du téléphone (390 px) au grand écran.
- Menu ☰, fenêtres en plein écran sur mobile, graphiques **tactiles** (toucher pour voir les valeurs).
- Zones sûres des écrans à encoche ; pas de zoom automatique dans les formulaires sur iPhone.

## 4. Calcul de la progression du capital

- **Capital** = capital initial + P&L nets des trades + dépôts − retraits ± ajustements de solde.
- **Performance %** : rendement composé trade par trade (indice base 100). Les dépôts et retraits **ne faussent pas** la performance.
- **Drawdown max** : plus forte baisse depuis un sommet.
- **Score de gestion** = Performance − poids × Drawdown max (poids réglable, 0,5 par défaut).

## 5. Saisie des données de capital

### A. Manuelle
1. **Trade par trade** (`Nouveau trade`) : avec captures, émotions et leçons.
2. **Mise à jour du solde** (`Capital`) : l'écart avec le capital calculé devient un « ajustement ».
3. **Dépôts / retraits** : enregistrés à part, sans effet sur la performance.

### B. Semi-automatique : import CSV
Exportez l'historique de votre plateforme, puis ouvrez `Import & API › Importer un fichier CSV` :
- **MetaTrader 4/5** : *Historique* › clic droit › *Rapport*.
- **cTrader** : *History* › *Export*.
- **Binance / Bybit** : *Historique des trades* › *Exporter*.
- **TradingView** : *Liste des transactions* › *Exporter*.

Les colonnes sont reconnues automatiquement et les doublons sont ignorés.

### C. Automatique : webhook (fonctionne en ligne)
La plateforme du trader envoie ses données à `POST https://votre-site/api/ingest` avec sa clé API personnelle :
```json
{ "apiKey": "ta_…", "type": "trade", "symbol": "EUR/USD", "direction": "long", "pnl": 165, "fees": 3.5, "date": "2025-01-15T14:30:00Z" }
{ "apiKey": "ta_…", "type": "balance", "balance": 12450.80 }
{ "apiKey": "ta_…", "type": "deposit", "amount": 500 }
```
Sources possibles :
- **MetaTrader** : un EA avec `WebRequest` dans `OnTradeTransaction` ;
- **cTrader** : un cBot ;
- **TradingView** : alerte avec « Webhook URL » ;
- **Python** : `requests.post(...)` programmé chaque soir pour le solde.

## 6. API (résumé)

| Route | Accès | Rôle |
|---|---|---|
| `GET /api/health` | public | état de la configuration |
| `GET /api/bootstrap` | public | données visibles par le visiteur |
| `GET /api/version` | public | compteur de changements (actualisation) |
| `GET /api/quotes?symbols=` | public | cours réels |
| `POST /api/auth/request` · `verify` · `logout` | public | connexion |
| `POST/PATCH/DELETE /api/data/:collection` | connecté | écritures (règles dans `src/rules.js`) |
| `PUT /api/settings` | admin | réglages |
| `POST /api/trades/:id/like` | connecté | j'aime |
| `POST /api/images` · `GET/DELETE /api/images/:id` | connecté / public | captures |
| `DELETE /api/me` | connecté | suppression de son compte |
| `DELETE /api/admin/users/:id` · `POST /api/admin/clear` | admin | administration |
| `POST /api/ingest` | clé API | import automatique |

## 7. Personnalisation rapide (`public/configs.js` › `CONFIG`)

- `pollSeconds` : fréquence de vérification des nouveautés (30 s ; `0` pour désactiver).
- `quotesRefreshSeconds` : rafraîchissement des cours (60 s).
- `currencies`, `markets`, `setups`, `emotions`, `palette` : listes des formulaires.
- `defaultSettings` : réglages initiaux du site (modifiables ensuite dans Admin › Réglages).

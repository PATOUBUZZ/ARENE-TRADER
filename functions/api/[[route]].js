/* =====================================================================
   functions/api/[[route]].js — point d'entrée Cloudflare Pages Functions
   ---------------------------------------------------------------------
   Le nom « [[route]] » capture TOUTES les adresses /api/… :
   /api/bootstrap, /api/data/trades, /api/images/…, etc.
   Tout le code serveur est rangé dans le dossier src/ (non publié).
   Les fichiers du dossier public/ restent servis tels quels (gratuit et
   illimité sur Cloudflare Pages) : seuls les appels /api comptent dans
   le quota des Functions (100 000 requêtes/jour en offre gratuite).
   ===================================================================== */
import { handle } from '../../src/router.js';

export const onRequest = context => handle(context);

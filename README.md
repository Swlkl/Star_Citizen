# SARK MAGELAN — Tracker

Site privé de l'organisation SARK MAGELAN (Star Citizen), réservé aux membres (connexion par pseudo et mot de passe, inscriptions fermées).

## Fonctionnalités

- **Accueil** : tâches effectuées (gains en aUEC, pour le groupe ou perso), classement jour / 7 jours / mois / saison, prochaine session, dons à confirmer
- **Objectifs** : vaisseau (achat ou location, image et prix en jeu), montant, minage (plan de raffinage), missions, salvage ; objectifs perso avec dons validés par leur créateur
- **Sessions** : sorties planifiées, réponses présent / peut-être / absent, places limitées, rappel 15 min avant
- **Calendrier** : semaine en kanban (tâches et sessions) et **synchronisation avec le jeu** (lecture du `Game.log` : achats et ventes → solde et gains, missions terminées → à noter en un clic)
- **Stats** : gains par semaine, rendement aUEC/heure par activité, par joueur, heures de jeu, jours actifs, archives des saisons
- **Orga** : membres et grades (spécialité + niveau), flotte commune, historique
- **Outils** : tous les vaisseaux, minage et salvage (avec calculateur de vente), routes commerciales, calculateur de paye, équipement
- **Admin** (officiers et admins) : comptes (création, mot de passe, blocage, rôle, solde), sauvegardes JSON / SQL, clôture de saison au wipe
- **Chat** de l'orga avec les grades, vidé automatiquement après 7 jours
- **Temps réel** : les changements des autres membres s'affichent sans recharger la page

## Structure

| Fichier | Rôle |
|---|---|
| `index.html` | Page unique du site |
| `style.css` | Thème de base |
| `dashboard.css` | Version tableau de bord : jetons, boutons, menu latéral, pull-down (se charge après `style.css`) |
| `dashboard.js` | Menus pull-down (Nouveau, compte), titre de page, raccourci Ctrl/⌘ + B |
| `app.js` | Connexion, état, temps réel, navigation, accueil, objectifs, calendrier, profil, flotte, chat |
| `admin.js` | Page Admin : comptes, sauvegardes, saisons |
| `sessions.js` | Sessions planifiées et rappels |
| `stats.js` | Page Stats (graphiques SVG) et saisons passées |
| `trade.js` | Routes commerciales (prix UEX Corp) |
| `payout.js` | Calculateur de paye d'une session |
| `treasury.js` | Cagnotte de l'orga (dépôts, votes à l'unanimité) |
| `notify.js` | Notifications, statut en jeu, locations de vaisseaux entre membres |
| `profiles.js` | Page Profils (profil de chaque membre) |
| `logsync.js` | Synchronisation avec le `Game.log` du jeu (Chrome, Edge, Opera, Brave) |
| `mining.js` | Minage et salvage (données UEX Corp) |
| `ships.js` | Catalogue des vaisseaux (UEX Corp) |
| `equipment.js` | Équipement (api.star-citizen.wiki) |
| `config.js` | URL et clé publique Supabase, nom du groupe, domaine des identifiants |

Site 100 % statique, hébergé sur GitHub Pages (branche `main`, dossier racine). Aucune compilation.

## Base de données

Supabase (Auth + Postgres + Realtime). Le script SQL « base complète » (tables, sécurité RLS, fonctions, temps réel) est conservé hors du dépôt ; il se relance sans risque dans le SQL Editor.
La clé publique (publishable / anon) est faite pour être dans le site ; ne jamais mettre la clé `service_role` ou secrète dans ce dépôt.

## Crédits

- Données vaisseaux et équipement : [api.star-citizen.wiki](https://api.star-citizen.wiki)
- Prix, minage et commerce : [UEX Corp](https://uexcorp.space)
- Formats du `Game.log` repérés grâce aux outils libres de la communauté (licence MIT)

Site de fans non officiel, non affilié à Cloud Imperium Games. Star Citizen® est une marque de Cloud Imperium Rights LLC.

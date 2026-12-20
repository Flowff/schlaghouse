# Schlaghouse : guide d'installation (≈ 30 minutes, 100 % gratuit)

L'app est une **web app** : elle s'installe sur l'écran d'accueil de l'iPhone depuis Safari, a sa propre icône, s'ouvre en plein écran et reçoit des notifications comme une vraie app.
Pas besoin de Mac, d'App Store ni de compte développeur Apple (99 $/an).

Les trois services utilisés sont gratuits et ne demandent **aucune carte bancaire** :

| Service | Rôle |
|---|---|
| **Supabase** | base de données partagée, comptes, envoi des notifications |
| **GitHub Pages** | héberge l'app (une adresse https) |
| **Safari sur iPhone** | installe l'app sur l'écran d'accueil (iOS 16.4 minimum) |

---

## Étape 1 : créer la base de données (Supabase)

1. Va sur **supabase.com** → *Start your project*, et crée un compte (avec GitHub ou un e-mail).
2. *New project* : nom `schlaghouse`, choisis un mot de passe de base de données (garde-le), région **Europe (Frankfurt ou Paris)**, plan **Free**.
3. Une fois le projet prêt, ouvre **SQL Editor** (menu de gauche) → *New query*, colle tout le contenu de `supabase/setup.sql` → **Run**. Tu dois voir « Success ».
4. Récupère deux valeurs (bouton **Connect** en haut, ou *Project Settings → API*) :
   - l'**URL du projet** (`https://xxxx.supabase.co`) ;
   - la clé **anon public** (ou **publishable**).

## Étape 2 : créer vos deux comptes et fermer les inscriptions

1. **Authentication → Users → Add user → Create new user** : ton e-mail + un mot de passe, coche **Auto Confirm User**.
2. Recommence pour ta copine (elle pourra choisir son mot de passe ; c'est elle qui le tapera dans l'app).
3. **Authentication → Sign In / Providers** (ou *Settings*) : désactive **Allow new users to sign up**.
   → Plus personne d'autre ne peut créer de compte : l'app est à vous deux uniquement.

## Étape 3 : générer les clés de notification

1. Ouvre le fichier `setup-vapid.html` (double-clic, il s'ouvre dans ton navigateur) → **Générer mes clés**.
2. Garde la page ouverte : tu as besoin des deux clés aux étapes 4 et 5.

## Étape 4 : remplir `config.js`

Ouvre `config.js` avec un éditeur de texte (Bloc-notes, TextEdit en mode texte brut…) et remplace :

- `SUPABASE_URL` → l'URL de l'étape 1 ;
- `SUPABASE_ANON_KEY` → la clé anon/publishable de l'étape 1 ;
- `VAPID_PUBLIC_KEY` → la **clé publique** de l'étape 3.

⚠️ La clé **privée** ne va **jamais** dans `config.js`.

## Étape 5 : installer la fonction qui envoie les notifications

1. Dans Supabase : **Edge Functions → Secrets** (ou *Project Settings → Edge Functions*) → ajoute trois secrets :
   - `VAPID_PUBLIC_KEY` = la clé publique ;
   - `VAPID_PRIVATE_KEY` = la clé privée ;
   - `VAPID_SUBJECT` = `mailto:ton-adresse@exemple.be` (ton vrai e-mail, Apple l'exige).
2. **Edge Functions → Deploy a new function → Via Editor**.
3. Nom de la fonction : **`notify`** (exactement). Remplace le code d'exemple par tout le contenu de `supabase/functions/notify/index.ts` → **Deploy**.
4. Dans les réglages de la fonction `notify`, désactive **Verify JWT / Enforce JWT verification** (la fonction vérifie elle-même que c'est l'un de vous deux qui l'appelle).

## Étape 6 : mettre l'app en ligne (GitHub Pages)

1. Crée un compte sur **github.com**.
2. **New repository** : nom `schlaghouse`, **Public**, coche *Add a README* → *Create*.
3. *Add file → Upload files* : glisse **tout le contenu** du dossier `schlaghouse` (fichiers et dossiers `icons`, `supabase`) → *Commit changes*.
4. **Settings → Pages** : *Source* = *Deploy from a branch*, *Branch* = `main`, dossier `/ (root)` → *Save*.
5. Après 1 à 2 minutes, l'app est disponible à l'adresse `https://TON-PSEUDO.github.io/schlaghouse/`.

> Le dépôt est public, mais c'est sans risque : l'URL et la clé anon sont faites pour être publiques, la base n'accepte que vos deux comptes, et la clé privée reste dans Supabase.

## Étape 7 : installer sur vos deux iPhone

Sur **chaque** iPhone :

1. Ouvre l'adresse dans **Safari** (pas Chrome).
2. Touche **Partager** (carré avec flèche) → **Sur l'écran d'accueil** → *Ajouter*.
3. Ouvre **Schlaghouse** depuis la nouvelle icône, connecte-toi, donne ton prénom.
4. Touche **Activer** (bandeau du haut) → *Autoriser* les notifications.
5. ⚙︎ Réglages → **M'envoyer une notification test** pour vérifier.

C'est prêt 🎉

---

## Utilisation

- **🏠 Maison** : un appui sur un bouton (pain, eau, Granou…) crée l'alerte et prévient l'autre. L'alerte reste affichée en haut jusqu'à ce que quelqu'un appuie sur **✓ Réglé**, ce qui prévient aussi l'autre (pour éviter d'acheter deux fois le pain). Le nombre d'alertes en cours s'affiche en pastille sur l'icône de l'app.
- **✏️ Autre…** : tape ce qui manque (« plus de café »).
- **🛒 Courses** : liste partagée en temps réel. Touche un article pour le cocher, × pour le supprimer, « Retirer les articles cochés » après les courses.
- **❤️** : envoie un cœur avec notification « Florent pense à toi ». Si l'autre a l'app ouverte, des cœurs s'envolent sur son écran.

## Modifier les boutons d'alerte

Dans `app.js`, tout en haut, la liste `ALERT_TYPES` : change l'emoji, le texte court (bouton) ou le texte long (notification), puis renvoie `app.js` sur GitHub (*Add file → Upload files*).

## Si quelque chose coince

| Problème | Solution |
|---|---|
| Pas de bouton « Activer » | L'app doit être ouverte **depuis l'icône** de l'écran d'accueil, pas dans Safari. iOS 16.4 minimum. |
| « Notification non envoyée » | Vérifie que la fonction s'appelle bien `notify`, que les 3 secrets existent et que *Verify JWT* est désactivé. Les erreurs sont visibles dans *Edge Functions → notify → Logs*. |
| L'autre ne reçoit rien | Elle doit avoir activé les notifications sur **son** iPhone. Le mode Concentration peut aussi les masquer. |
| « Connexion impossible » après une longue pause | Le projet Supabase gratuit se met en veille après 7 jours **sans aucune utilisation**. Ouvre supabase.com → ton projet → *Restore*. En usage quotidien, ça n'arrive pas. |
| Je vois toujours l'ancienne version | Ferme complètement l'app (balayer vers le haut) et rouvre-la, deux fois si besoin. |

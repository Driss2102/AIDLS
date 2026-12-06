# Guide de démonstration AIDLS

## Démarrage et accès

Ouvrir PowerShell dans le dépôt et lancer `./Start-AIDLS.ps1`, ou
`npm.cmd run workflow`. Node.js 24.15+ et Git sont nécessaires. Aucune dépendance
npm à installer. Ouvrir http://127.0.0.1:3030.

La page Configuration enregistre les clés dans `.env.local`, ignoré par Git.
Elles ne sont pas renvoyées après enregistrement. Les connecteurs du chat ne
transmettent pas leurs identifiants au programme autonome.

- OpenRouter : créer une clé sur https://openrouter.ai/keys. Modèle initial :
  `openrouter/free`. Un modèle explicite doit se terminer par `:free`.
- ClickUp : Settings → Apps → API Token, avec accès à la liste **AI Workflow Demo**
  de Team Space, configurée dans le profil.
- GitHub : la session Git Credential Manager existante est réutilisée en mémoire
  si disponible, sans copier le jeton dans un fichier. Sinon, token personnel
  limité à `Driss2102/AIDLS`, avec **Contents**,
  **Pull requests** et **Issues** en lecture/écriture, **Actions** et **Metadata**
  en lecture. Les commits de tickets ne modifient pas les workflows GitHub.

La branche `feat/ai-workflow` doit exister sur GitHub avant de publier les PR
de tickets. Le moteur l’utilise comme base, sans fusion automatique.
Le port 3000 doit être libre pour visualiser l’application d’un ticket.

## Parcours avec une seule personne

1. Enregistrer les clés, puis cliquer **Synchroniser**.
2. Cliquer une seule fois **Créer le ticket de démo**. Le besoin créé dans ClickUp
   demande d’afficher la date limite d’annulation de chaque réservation.
3. Attendre le livrable du PO. Choisir **Product Owner** dans « Je joue le rôle »,
   lire les critères et le parcours, puis approuver.
4. Choisir ensuite le rôle attendu pour examiner l’architecture, le frontend et
   le développement. Les agents démarrent après validation des prérequis.
5. Si un livrable ne convient pas, demander une correction avec un commentaire,
   ou bloquer avec une question. Les agents ne s’auto-approuvent jamais.
6. Le développeur livre des tests locaux réussis et une PR brouillon. Examiner
   les différences et le rapport avant la validation technique.
7. Cliquer **Voir l’application du ticket**, puis ouvrir http://127.0.0.1:3000
   pour examiner la branche réelle. Ce bouton redémarre cette version.
8. Revenir au rôle PO et accepter après vérification des critères. La PR devient
   prête pour revue lorsque la CI de son commit réussit aussi.

Les décisions portent une identité réelle et un rôle de démonstration. GitHub
ne permet pas d’approuver sa propre PR : la validation technique AIDLS figure
donc dans un commentaire, sans prétendre à une revue indépendante.

## Changement du PO pendant le travail

Le panneau **Logs du ticket**, sous la liste des tickets, regroupe les étapes,
validations, appels OpenRouter (modèle, tokens et coût déclaré), actions des
agents et synchronisations. Les filtres permettent de consulter les erreurs
ou un type d’événement ; **Agrandir** ouvre un journal plus large. L’affichage
est actualisé toutes les trois secondes sans appel IA supplémentaire. **Pause
affichage** fige uniquement ce journal, sans suspendre les agents.

Les actions des anciennes exécutions sont reconstituées à partir des outils
enregistrés et marquées **Archive** : leur heure exacte n’était pas disponible.
Les nouveaux outils enregistrent début, résultat et erreur. Les clés sont
masquées ; les prompts, raisonnements internes et contenus complets des fichiers
ne sont pas exposés dans le journal. Les 500 événements de workflow les plus
récents sont présentés avec l’historique des appels et outils du ticket.

Activer **Faire une pause après chaque validation d’étape** pour observer les
passages. Une pause en cours d’agent préserve les fichiers ; sa prochaine action
contrôlée sera interrompue.

Dans ClickUp, remplacer les occurrences métier de `24 h` par `2 h`, enregistrer
et synchroniser. Le texte sous **Suivi de livraison** est réservé au suivi :
une modification de ce bloc ne déclenche pas de révision métier.

Le moteur crée V2, conserve V1 et suspend conservativement les étapes du ticket
et leurs dépendances. Le rapport montre les besoins avant/après et le périmètre
de reprise. Une PR existante repasse en brouillon via la file de synchronisation.
Une erreur du service distant est affichée ; une opération en attente n’est
pas présentée comme réussie.

Jouer le PO pour approuver la reprise. Le PO clarifie V2, puis les rôles
nécessaires réexaminent le travail dans la même branche. Une décision V1 ou une
réponse IA V1 ne peut pas autoriser V2. Tout nouveau changement exige une autre
décision. Pour une correction sans modifier le besoin : utiliser **Demander une
correction** ; le nouveau livrable possède un autre identifiant.

## Mémoire, quotas et reprise

SQLite et les worktrees sont dans `.runtime/`, hors de Git. La mémoire conserve
révisions, messages d’exécution, livrables, décisions, tests, tentatives et
opérations à synchroniser. Les documents complets restent accessibles ; seuls
les éléments utiles sont transmis à chaque rôle. Les extraits de code et de
contexte envoyés quittent le poste lors de l’appel au fournisseur IA.

Le PO dispose uniquement de l’outil de livraison métier : il clarifie le besoin
sans auditer le code. Les autres rôles reçoivent seulement leurs outils utiles ;
leur dernier appel autorisé est réservé à la présentation du livrable.

Limites locales : 40 requêtes/jour UTC, 20/ticket, 6/exécution de rôle et deux
cycles de correction des tests. Les tentatives échouées comptent. Les autres
usages de ta clé OpenRouter peuvent consommer du quota hors de ce programme.
Aucun repli vers un modèle payant n’est autorisé.

Après correction d’une clé ou erreur réseau, cliquer **Reprendre**. Une exécution
interrompue réutilise son historique et conserve le décompte de ses appels.
Le plafond journalier se renouvelle au jour UTC ; les plafonds par ticket et
exécution sont cumulatifs. Pour un nouvel essai complet, créer un autre ticket.
On peut ajuster explicitement les plafonds dans le profil puis redémarrer.

Après un arrêt du programme, les agents en cours apparaissent en pause :
synchroniser, examiner et reprendre. Le programme doit rester actif et connecté.
ClickUp est relu toutes les 60 secondes et avant publication/validation. Les
commentaires de suivi ne déclenchent pas l’IA. Les écritures distantes utilisent
des marqueurs de déduplication et une file persistante.

## Tests et limites du prototype

`npm.cmd run check` vérifie le contexte puis l’application et le workflow.
`npm.cmd run test:workflow` cible le moteur, les outils et l’API locale.
Les réponses distantes sont simulées dans les tests. La recette réelle demande
les trois clés et de vraies validations humaines ; les tests ne les fabriquent pas.

La détection d’impact est conservatrice à l’intérieur d’un ticket. L’analyse
fine entre plusieurs tickets n’est pas incluse. Le pilote est séquentiel,
mono-utilisateur, lié à un profil. Un autre projet nécessite ses chemins,
documents, commandes et les runtimes permettant de le construire et tester.

Les outils de fichiers sont restreints par rôle. Pour la démo Node, tests et
aperçu utilisent les permissions Node et un environnement sans clés du
coordinateur. Ces garde-fous ne remplacent pas une VM pour du code hostile.
Le tableau est local, avec jeton de session et contrôle d’origine sur ses actions.

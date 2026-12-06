# AIDLS — Atelier local de développement avec agents IA

Prototype ClickUp → agents PO / architecte / frontend / développeur → validations
humaines → pull request GitHub testée. Une personne peut jouer les quatre rôles.
Le projet de démonstration est une application de réservation de salles.

## Démarrer

Node.js **24.15+**, Git et des accès OpenRouter, ClickUp et GitHub sont nécessaires.
La session Git existante est réutilisée si disponible ; sinon fournir un token
GitHub. Aucun package npm à installer.

```powershell
./Start-AIDLS.ps1
```

Ouvrir **http://127.0.0.1:3030**, enregistrer les clés dans Configuration, puis
créer le ticket de démonstration. Les clés et l’état SQLite restent hors de Git.
Le modèle initial est `openrouter/free`, avec des limites locales et sans repli
vers un modèle payant.

Le bouton **Voir l’application du ticket** démarre sa version sur le port 3000.
Pour lancer uniquement l’application de référence : `npm.cmd start`.

## Tester et comprendre

```powershell
npm.cmd run check
npm.cmd run test:workflow
```

Le [guide de démonstration](docs/workflow-clickup.md) décrit les clés, les rôles,
le changement 24 h → 2 h, les quotas, la reprise et les limites du prototype.
Le profil de projet se trouve dans `profiles/webs.json`. Le moteur et le tableau
sont dans `workflow/` ; la mémoire persistante et les worktrees dans `.runtime/`.

Une approbation est liée à une révision et à un livrable précis. Un besoin modifié
suspend le travail et invalide les anciennes décisions. Une livraison exige les
tests locaux, la CI du commit de PR, la validation technique et l’acceptation PO.

La branche `feat/ai-workflow` sert de base aux PR `aidls/<ticket>`. Aucune fusion
ou mise en production automatique. Les tests utilisent des réponses contrôlées ;
la recette avec les trois services réels demande les clés et les validations humaines.

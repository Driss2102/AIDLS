# WebS — Réservation de salles

La branche `demo/clickup-flow` part de la version 24 h. Le déroulé ClickUp et
la validation par le PO sont décrits dans [Workflow AI-DLC](docs/workflow-clickup.md).

Prototype de Master Web Services pour montrer comment un changement d’exigence
du Product Owner se propage aux tâches API, interface et tests pendant le
développement. Les réservations de démonstration sont recréées à chaque
démarrage. Les rôles d’agents sont représentés par des tâches versionnées.

## Démarrer

Node.js 20 ou plus récent et Git sont requis. Ouvrir PowerShell dans le dossier
du projet et exécuter la commande suivante.

```powershell
npm.cmd start
```

Ouvrir [http://localhost:3000](http://localhost:3000). Trois réservations sont
créées au démarrage, à 1 h, 3 h et 26 h. Le délai affiché et le bouton
d’annulation reflètent ce que l’API autorise au moment du chargement.

## Rejouer le changement

```powershell
npm.cmd run demo:change
git log --oneline --decorate
git diff v1 change-requested -- context
git diff change-requested v2
npm.cmd run check
```

| Étape Git | Politique approuvée par le PO | Réaction attendue |
|---|---|---|
| `v1` | V1, 24 h | Les tâches travaillent avec la V1. Une demande à 3 h est refusée. |
| `change-requested` | V2, 2 h | Les tâches associées passent à `needs-review`. Le contrôle signale les versions obsolètes et le test HTTP à 3 h échoue sur l’ancienne API. |
| `v2` | V2, 2 h | Les tâches sont alignées. Une demande à 3 h est acceptée et une demande à 1 h est refusée. |

Pour essayer le contrôle sur le code intermédiaire, utiliser un clone local
séparé afin de conserver le dossier de travail sur la V2.

```powershell
git clone . ../webS-avant-synchronisation
git -C ../webS-avant-synchronisation switch --detach change-requested
Push-Location ../webS-avant-synchronisation
try {
    npm.cmd run check:context
    npm.cmd test
} finally {
    Pop-Location
}
```

Le contrôle de contexte indique les tâches à reprendre et retourne un code de
sortie non nul. Les tâches sont mises à jour dans le workflow Git local. Un
développeur ou son agent lit la version approuvée, actualise son travail et
renseigne la version de contexte associée à sa tâche. `npm.cmd run check` est
la commande à lancer avant l’intégration.

## API REST

| Méthode et route | Résultat |
|---|---|
| `GET /api/rooms` | Liste les salles. |
| `GET /api/reservations` | Liste les réservations et expose la version, le délai et l’éligibilité de chacune. |
| `POST /api/reservations` | Crée un créneau d’une heure. Le corps JSON contient `roomId` et `startsAt`, au format UTC `YYYY-MM-DDTHH:mm:ss.sssZ`. |
| `POST /api/reservations/:id/cancel` | Annule si le délai le permet. Retourne `409` si la réservation est trop proche. |

Les fichiers de contexte sont référencés dans `context/index.json`. La règle
approuvée est dans `context/requirements.json`, la mise en œuvre dans
`src/cancellation-policy.mjs` et les tests dans `test/reservations.test.mjs`.

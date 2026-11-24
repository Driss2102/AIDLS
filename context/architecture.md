# Architecture

Un serveur HTTP Node.js expose l’API REST et sert l’interface statique sur la
même origine. Le prototype tourne en local. Il utilise une session de
démonstration commune et initialise ses données en mémoire à chaque démarrage.

L’API applique la règle d’annulation de `src/cancellation-policy.mjs`. L’interface
affiche le délai et l’éligibilité renvoyés par l’API. Les tests exercent les
limites de la règle approuvée dans `requirements.json` via les routes HTTP.

Chaque changement d’exigence incrémente sa version. Les tâches associées passent
à `needs-review`. Chaque rôle actualise sa version de contexte après avoir
appliqué ou vérifié le changement, puis renseigne son statut. La commande
`npm run check` vérifie la cohérence entre exigences, tâches et code, puis
exécute les tests. L’équipe utilise le résultat pour décider d’intégrer le code.

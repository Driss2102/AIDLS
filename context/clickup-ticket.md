## Exigence métier

En tant que personne ayant réservé une salle, je veux pouvoir annuler ma
réservation avant la date de début afin de libérer le créneau.

- Délai minimal : 24 h.
- Une réservation confirmée peut être annulée si elle commence au moins 24 h plus tard.
- À exactement 24 h, l’annulation est autorisée.
- Sous ce seuil, l’API retourne `409` et l’interface affiche que le délai est dépassé.
- Une annulation réussie libère le créneau. Répéter cette demande conserve l’état annulé.

## Suivi de livraison

- Projet Master Web Services, exigence `REQ-07`.
- Dépôt de la démonstration : [AIDLS](https://github.com/Driss2102/AIDLS).
- Toute modification métier déclenche une analyse d’impact avant modification du code.
- La revue de la pull request vérifie le lien avec ce ticket et les résultats des tests.

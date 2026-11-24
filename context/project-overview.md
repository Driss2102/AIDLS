# Réservation de salles

Le service permet de consulter les salles, de vérifier les réservations, de
réserver un créneau et de demander une annulation. La règle `REQ-07` définit le
délai d’annulation et son seuil inclusif. Sa valeur approuvée figure dans
`requirements.json`.

Le Product Owner approuve les exigences et leurs changements. Les tâches dans
`Task.yaml` indiquent, pour chaque rôle, la version de l’exigence qu’il a prise
en compte. Un agent ouvre `index.json`, retrouve sa tâche et lit l’exigence
approuvée avant de reprendre le travail.

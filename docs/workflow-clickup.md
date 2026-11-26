# Démonstration WebS avec ClickUp

Le PO formule le besoin. L’agent le transforme en ticket avec critères
d’acceptation. Le PO valide cette première version, qui devient la référence
de la branche, puis ouvre une modification pendant le développement. La
révision métier est calculée à partir du bloc `Exigence métier`. Un ajout au
bloc `Suivi de livraison`, comme le lien de la PR, laisse cette révision intacte.

## Démonstration locale

```cmd
npm.cmd run clickup -- local init
npm.cmd run clickup -- local check
npm.cmd run clickup -- local change 2
npm.cmd run clickup -- local handoff
npm.cmd run check
```

`local init` fixe la V1 à 24 h. `local change 2` modifie la copie locale du
ticket et livre une notification signée au même traitement que le webhook
ClickUp. Le rapport indique les tâches touchées et les cas à 1 h, 2 h et 3 h.
Avant la décision du PO, `local handoff` échoue comme prévu. `npm.cmd run check`
vérifie les tests de la V1. Une fois la décision prise, la commande
`local approve <EMPREINTE>` enregistre l’accord dans `.webs-workflow/local/`.
`local handoff` fournit alors la consigne de développement, tandis que `local
check` exige le contexte et le code correspondant à la révision approuvée.

L’option `--with-agent` après `local change 2` déclenche une analyse Codex en
lecture seule si le CLI est configuré. Le rapport déterministe est disponible
à chaque révision sans connexion. Pour une répétition rapide sans état, lancer
`npm.cmd run clickup -- demo`.

## Raccordement ClickUp

Utiliser le contenu de `context/clickup-ticket.md` comme description du ticket
initial. Configurer `CLICKUP_API_TOKEN` dans l’environnement du processus, puis
associer le ticket à la V1 avec son identifiant ClickUp natif.

```powershell
npm.cmd run clickup -- bind <ID_CLICKUP>
```

Versionner `context/clickup-baseline.json` après la validation de la V1. Créer
ensuite un [webhook ClickUp](https://developer.clickup.com/reference/createwebhook)
limité à ce ticket, pour l’événement `taskUpdated`. Fournir un relais HTTPS
autorisé qui transmet le corps et l’en-tête `X-Signature` d’origine à
`/webhooks/clickup` sur le port local 3032. Configurer `CLICKUP_WEBHOOK_ID` et
`CLICKUP_WEBHOOK_SECRET` dans l’environnement du listener.

```powershell
npm.cmd run clickup -- listen --with-agent
```

Avec `--with-agent`, un Codex CLI déjà installé et authentifié reçoit les
versions avant et après et analyse le dépôt en lecture seule. Sur Windows,
`WEBS_CODEX_EXECUTABLE` peut indiquer le chemin de `codex.exe`. Le listener
peut également générer le rapport déterministe sans cette option. Les rapports
d’impact et d’agent sont dans `.webs-workflow/`, un dossier ignoré par Git.

## Décision du PO et pull request

1. Pendant que la branche V1 est ouverte, remplacer les mentions de `24 h` par
   `2 h` dans le bloc métier du ticket et enregistrer. Observer le rapport
   et la décision en attente. `npm.cmd run clickup -- review` relit le ticket
   sur demande.
2. Le PO examine le changement et valide explicitement l’empreinte affichée
   avec `npm.cmd run clickup -- approve <EMPREINTE>`. Cette commande est prévue
   pour un opérateur humain dans son terminal. Le mode d’analyse de l’agent ne
   dispose pas d’écriture. Une nouvelle description rend l’ancienne décision
   inapplicable si son empreinte diffère.
3. Lancer `npm.cmd run clickup -- handoff` pour produire la consigne après
   vérification de la décision. L’agent de développement actualise la branche. Il
   relit le ticket, synchronise `requirements.json`, `Task.yaml` et la règle de
   l’API, puis vérifie le rendu et les cas à 1 h, 2 h et 3 h. La commande
   `npm.cmd run clickup -- check` relit la demande courante et échoue tant que
   la révision applicable et le code divergent ou que l’approbation manque.
4. Ouvrir la pull request avec le lien ClickUp et ajouter son lien dans le bloc
   de suivi du ticket. `WebS CI` exécute `npm run check` sur GitHub. La CI
   vérifie le contexte versionné et les tests. Le contrôle en direct du ticket
   s’exécute séparément avec `clickup -- check` avant la revue. La protection de
   la branche distante peut rendre le test CI et une revue humaine obligatoires.
   Le [modèle de pull request](../.github/pull_request_template.md) prévoit un
   emplacement pour renseigner le résultat du contrôle du ticket.

Le flux fournit une preuve locale pour le changement V1 → V2. Les tests GitHub,
l’arrivée d’un événement ClickUp réel et le lancement automatique de Codex se
vérifient après configuration du dépôt distant, du webhook et du CLI.

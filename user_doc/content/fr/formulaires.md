---
title: "Formulaires"
weight: 7
---

# Formulaires

Certains documents sont des formulaires produits par un logiciel : la mise en page est toujours la même, chaque information est rangée sous un libellé fixe, et certaines rubriques se répètent (plusieurs faits, plusieurs personnes, plusieurs objets). Pour ces documents, MarkNeurone lit le formulaire à l'aide d'un modèle et propose, pour chaque fait, personne ou objet, l'élément et ses propriétés.

Rien n'entre dans le graphe sans votre validation. Chaque objet créé garde la référence au passage d'où vient sa valeur, comme un surlignage fait à la main.

La lecture de formulaires s'applique aux PDF qui ont une couche texte. Les pages numérisées ne sont pas lues de cette façon.

## Ouvrir un formulaire

Le bouton formulaire de la barre d'outils du lecteur (icône presse-papiers) ouvre le formulaire lorsqu'un seul modèle correspond à la première page du document. Sinon, il ouvre la [liste des modèles](#gérer-les-modèles), d'où vous choisissez le modèle, en importez un ou en créez un à partir du document.

Le panneau de droite affiche alors :

- **Document** : les informations générales du formulaire (référence, date...), ajoutées comme propriétés de l'élément qui porte le document, et le texte des rubriques que le modèle verse dans sa note ;
- **une section par rubrique** du modèle, avec la liste de ses blocs : un bloc par fait, par personne, par objet.

Les valeurs reconnues sont soulignées dans le document. Un clic sur une valeur soulignée ouvre le bloc correspondant dans le panneau.

En haut du panneau, l'icône liste ouvre la liste des modèles, le crayon ouvre le modèle dans l'éditeur, et la corbeille propose d'[effacer les surlignages du document](#recommencer-un-document).

Un clic sur un passage déjà surligné ferme le formulaire et affiche la fiche de l'élément. Le bouton formulaire le rouvre.

## Valider un bloc

Un clic sur un bloc ouvre sa fiche :

- **Libellé** et **Tags** de l'élément, proposés par le modèle et modifiables ;
- **Éléments existants proches** : lorsque le nom ressemble à celui d'un élément du dossier, les candidats sont affichés avec ce qui les distingue (date de naissance, adresse, éléments liés). La création d'un nouvel élément reste le choix par défaut. Pour rattacher le bloc à un élément existant, sélectionnez-le explicitement ;
- **les champs** du bloc, chacun avec sa case à cocher et sa valeur modifiable. Une période (« Entre le ... et le ... ») devient un événement de l'élément, avec une date de début et de fin. Un libellé absent du modèle est proposé décoché. Une date illisible est signalée et proposée décochée ;
- **Liens** : lorsque le modèle le prévoit, des liens vers les blocs d'une autre rubrique (par exemple d'une personne vers un fait). Un lien est coché d'office lorsque la rubrique visée ne compte qu'un bloc, décoché sinon. Si le modèle le demande, un lien vers l'élément qui porte le document est aussi proposé, coché.

« Créer » (ou « Rattacher ») crée l'élément, les champs cochés et les liens cochés. « Écarter » retire le bloc des propositions pour ce document. Un bloc créé apparaît coché dans la liste, et le bloc suivant s'ouvre.

Les nouveaux éléments sont placés sur le canvas sous l'élément qui porte le document, une ligne par rubrique.

Lorsque le bloc est rattaché à un élément qui a déjà une propriété de même nom et de même valeur, cette propriété n'est pas ajoutée une seconde fois : le passage est seulement ajouté à ses sources.

La ligne **Document** se valide de la même façon : « Ajouter » enregistre les champs cochés sur l'élément qui porte le document. Si plusieurs éléments portent le document, choisissez lequel. Le texte versé dans la note s'ajoute à la suite de la note existante. Un texte déjà présent dans la note n'est pas ajouté une seconde fois.

## Relire puis tout ajouter

Vous pouvez aussi relire tous les blocs avant d'ajouter quoi que ce soit. Un bloc sur lequel vous avez cliqué, ou dont vous avez modifié une valeur, est marqué d'un œil et garde vos corrections. Un bloc ouvert automatiquement après une création ne compte pas comme relu tant que vous n'y avez rien modifié.

« Ajouter les blocs relus », en bas du panneau, crée en une fois les blocs relus, rubrique par rubrique, avec les choix faits dans chaque fiche, puis les informations du document si vous les avez relues. Les blocs que vous n'avez pas ouverts ne sont pas ajoutés.

Un lien coché vers un bloc pas encore créé (par exemple d'une personne vers un fait) est créé en même temps que ce bloc.

Les corrections restent en mémoire si vous fermez le formulaire ou changez de document, jusqu'au rechargement de la page.

## Recommencer un document

La corbeille, en haut du panneau du formulaire ou du panneau « Éléments du document », efface tous les surlignages du document. Une confirmation s'affiche sous la barre d'outils. Une case, cochée par défaut, supprime aussi les éléments et liens créés uniquement depuis ce document. Les blocs du formulaire redeviennent alors à valider. Voir [Retrouver les passages d'origine](retrouver-les-passages.md#effacer-tous-les-surlignages-dun-document).

## Gérer les modèles

La liste « Modèles de formulaire » s'ouvre par le bouton formulaire, ou par l'icône liste en haut du panneau d'un formulaire. Elle présente tous les modèles, ceux qui correspondent au document en premier. Pour chacun :

- un clic sur son nom ouvre le formulaire, si le modèle correspond au document ;
- le crayon l'ouvre dans l'éditeur, appliqué au document ouvert, même s'il ne lui correspond pas ;
- la flèche l'exporte en fichier JSON ;
- la corbeille le supprime, après confirmation.

« Importer un modèle » ajoute un fichier JSON. Un modèle de même identifiant est remplacé. « Créer depuis ce document » ouvre l'éditeur avec un modèle tiré du document.

Les mêmes modèles se gèrent aussi dans l'onglet « Formulaires » des [réglages](reglages.md). Ils sont enregistrés sur le poste, pour tous les dossiers, et ne font pas partie de l'export d'un dossier : pour les utiliser sur un autre poste, exportez-les puis importez-les.

## Créer ou modifier un modèle

Un modèle se fait à partir d'un document que vous avez lu et surligné comme d'habitude. Il n'y a rien de plus à apprendre : ce que vous avez surligné dit ce qui compte dans ce type de document.

1. Ouvrez un exemplaire du formulaire et surlignez-le normalement. Pour un élément qui se répète (une personne, un fait, un associé), un seul suffit : surlignez son nom comme **Élément**, puis ses informations comme **Propriété** ou **Événement** de cet élément. Surlignez de la même façon les informations générales du document comme propriétés de l'élément qui porte le document.
2. Ouvrez la liste des modèles (bouton formulaire) et cliquez sur « Faire un modèle de mes surlignages ».
3. L'éditeur s'ouvre sur le modèle obtenu. Le document encadre chaque élément trouvé, y compris ceux que vous n'avez pas surlignés : trois autres associés, par exemple, bâtis comme le premier.
4. Donnez un nom au modèle et enregistrez. Le formulaire s'ouvre : les éléments que vous aviez surlignés sont déjà créés, les autres sont proposés.

Le modèle reprend vos choix : le tag de l'élément, le nom et le type de chaque propriété, et l'élément auquel vous l'avez rattachée. Une information écrite ailleurs dans le document (un numéro sur la page de garde, rattaché à la société décrite plus loin) ira à cet élément dans les documents suivants. Il retient l'information (le libellé « Adresse » du formulaire), pas le texte surligné : les documents suivants du même type seront lus de la même façon.

Les informations du formulaire que vous n'avez pas surlignées restent dans le modèle : sur les documents suivants, elles sont proposées décochées dans la fiche de chaque élément, sous le nom de leur libellé. Elles n'entrent dans le graphe que si vous les cochez. Une information vide sur l'exemplaire ne peut pas être surlignée ni reconnue : choisissez de préférence un exemplaire bien rempli.

Pour chaque surlignage, l'éditeur cherche le libellé auquel le texte répond : celui placé au-dessus, ou à sa gauche sur la même rangée. Un surlignage qui ne répond à aucun libellé (une phrase dans un texte libre) n'entre pas dans le modèle, et un message en donne le nombre. Si aucun surlignage ne répond à un libellé, le modèle n'est pas créé.

Le bouton est grisé tant que le document n'a aucun surlignage. Pour un formulaire à cases ou un PDF à champs, dont les valeurs ne se surlignent pas de cette façon, il est remplacé par « Créer depuis ce document », qui propose un premier modèle complet à régler dans le panneau.

Le crayon ouvre un modèle existant dans le même éditeur.

### Ce que montre le document

- **Un cadre plein et teinté** entoure chaque élément trouvé, avec son tag et son rang : « Associé 1 », « Associé 2 ». Un cadre qui englobe deux éléments, ou qui en coupe un en deux, signale que le début d'un élément est mal placé.
- **Un cadre en pointillé** entoure chaque rubrique qui donne quelque chose.
- **Les valeurs reprises** sont en couleur, et ce qui nomme l'élément est entouré d'un trait plein.
- **Les valeurs que le modèle pourrait reprendre** sont marquées en gris.
- **Les textes non lus** sont signalés en jaune dans les rubriques que le modèle reprend.

Un élément va du libellé où il commence jusqu'à l'occurrence suivante de ce libellé, ou jusqu'au titre de rubrique suivant. Lorsque les éléments sont décrits avant le premier titre, ou dans un document sans titre, le modèle a une rubrique « Début du document ».

### Compléter sans quitter l'éditeur

Un clic ou une sélection sur une valeur marquée en gris propose de la reprendre : **Propriété**, **Élément** ou **Ajouter au nom de l'élément**. Sur un texte rattaché à rien, **Titre de rubrique** déclare un titre qui n'a pas été reconnu.

### Corriger

Un clic sur un texte déjà repris propose ce qui s'applique :

| Texte cliqué | Choix proposés |
| --- | --- |
| Titre | **Ce n'est pas un titre** : la rubrique est retirée, par exemple lorsqu'un nom écrit en grand a été pris pour un titre |
| Libellé | **Un nouvel élément commence ici**, ou **Ne commence pas un élément**. **Nom de l'élément** et **Ajouter au nom de l'élément**. **Ne pas reprendre** |
| Valeur | **Nom de l'élément** et **Ajouter au nom de l'élément**. **Valeur vide** : ce texte ne sera plus lu comme une valeur (« Non renseigné »). **Titre de rubrique**, lorsqu'un titre a été lu à la suite de la valeur précédente. **Ne pas reprendre** |

Un clic sur un texte signalé en jaune propose de le reprendre, d'en faire un titre ou de ne plus le signaler. Pour un nouveau modèle, seules les rubriques qu'il reprend sont concernées, et les valeurs proposées en gris ne sont pas signalées.

Les cadres et les textes marqués existent pour les formulaires à libellés et les fiches en colonnes. Pour un formulaire à cases ou un PDF à champs, l'éditeur s'ouvre sur le premier modèle complet tiré du document, qui se règle dans le panneau.

### Le panneau

Le panneau montre ce que le modèle créera : chaque rubrique qui donne quelque chose, une seule ouverte à la fois.

- **Éléments trouvés** : le nom de chaque élément lu dans le document. Un clic mène à l'élément. Un élément sans nom est signalé ;
- **Nom de l'élément** : les informations qui le composent, chacune retirée par sa croix ou ajoutée depuis la liste. Une période ajoutée au nom n'y met que sa première date ;
- **Tags** ;
- **Informations** : une ligne par information reprise, avec la valeur lue dans le document. La croix la retire. Un clic sur la ligne permet de renommer la propriété et de changer son type (texte, date, nombre, oui / non, événement, lu sans être proposé pour servir au nom ou à un champ composé). Les informations non reprises sont listées à part et se reprennent d'un clic ;
- **Réglages** : ce que donne la rubrique (des éléments, des informations du document, une liste d'éléments, rien, ou la note du document), le libellé où commence un élément, et les liens proposés vers les éléments d'autres rubriques, avec leur nom (par exemple « victime de »). Le nom d'un lien peut reprendre une valeur entre accolades : `{Qualité} de` propose « Président de » pour le président et « Gérant de » pour le gérant.

Une information de type « Oui / non » crée une propriété booléenne : « oui », « x », « coché » ou « vrai » donnent oui, « non » ou « faux » donnent non, toute autre valeur reste du texte. Dans un formulaire à cases ou un PDF à champs, chaque case est aussi proposée comme information « Oui / non », non reprise au départ : activée, elle vaut oui si la case est cochée et non sinon, alors que « Cases cochées » ne retient que les cases cochées.

Une case vide ne veut pas toujours dire non : la question a pu être sautée, ou ne pas concerner le demandeur. Un « Non » venu d'une case vide est donc proposé décoché dans la fiche de l'élément, et n'entre dans le graphe que si vous le cochez. Une rubrique dont les seules valeurs sont de tels « Non » ne donne pas d'élément. N'activez « Oui / non » que pour les cases où le vide signifie vraiment non.

« Ajouter un champ composé » crée une information faite d'autres informations, par exemple une adresse `{N° de la voie} {Type de voie} {Libellé de voie}` ou une date `{Jour}/{Mois}/{Année}`.

### À vérifier

Le bas du panneau liste ce qui ne tient pas dans le document ouvert. Un clic mène à l'endroit concerné :

- une rubrique dont le titre est absent du document ;
- une rubrique qui devrait donner des éléments et n'en trouve aucun ;
- un élément sans nom ;
- plusieurs éléments d'une rubrique portant le même nom : ajoutez au nom une information qui les distingue ;
- un élément auquel manque une information imprimée dans tous les autres éléments de la rubrique : le début de l'élément est peut-être mal placé. Une information imprimée mais laissée vide n'est pas signalée ;
- le nombre de textes non lus signalés. Un clic mène au texte suivant.

Ces points n'empêchent pas d'enregistrer : un document peut contenir une rubrique vide ou deux faits de même nom.

### Lecture

La section « Lecture », en bas de la liste, réunit ce qui règle la lecture du document plutôt que son contenu : la lecture ligne par ligne ou en colonnes (libellé à gauche de sa valeur), les textes de la première page qui reconnaissent le formulaire, les valeurs vides, les textes à ne pas signaler et le nom du lien de chaque élément vers le document (laissé vide, aucun lien n'est proposé). La première lecture du document les règle, et les clics sur le document les complètent. Un modèle ne peut être enregistré que s'il a un nom et au moins un texte qui reconnaît le formulaire.

### Textes repris du document

Les clics recopient dans le modèle le texte cliqué. Un modèle est fait pour être exporté et partagé : un clic sur une valeur, comme un nom ou une adresse, pris pour un titre ou une valeur vide, y ferait entrer une donnée de la pièce. La première lecture recopie aussi des lignes du document : textes de la première page, valeurs vides, titres et libellés. Avant « Enregistrer » ou « Exporter », l'éditeur liste donc les textes repris du document qui figurent encore dans le modèle. Pour un modèle déjà enregistré, seuls les ajouts depuis le document ouvert sont listés. Retirez ceux qui ne sont pas des libellés, puis cliquez à nouveau sur le bouton pour poursuivre.

« Enregistrer » ajoute le modèle aux réglages, ou remplace celui qui était modifié, et ouvre le formulaire. « Exporter » produit le fichier JSON. Fermer l'éditeur sans enregistrer abandonne les modifications.

Le modèle des réglages et un fichier exporté sont deux copies distinctes. Importer à nouveau un ancien fichier remplace le modèle des réglages et efface les modifications faites depuis dans l'éditeur.

### Formulaires à cases

Certains formulaires administratifs sont imprimés avec des cases : la valeur est écrite dans la case et son libellé est imprimé dessous, plusieurs champs se partagent une ligne, et les rubriques sont des bandeaux en capitales. Lorsque le texte saisi a été ajouté par un logiciel par-dessus le formulaire vierge, dans une police à part, MarkNeurone le reconnaît et lit le formulaire d'après la position des valeurs :

- chaque bandeau ouvre une rubrique, qui donne un seul élément ;
- une valeur est rattachée au libellé imprimé sous sa case. Sans libellé juste sous la case, elle est rattachée au libellé terminé par deux-points placé à sa gauche (« Kilométrage inscrit au compteur : »), sinon au libellé le plus proche, dessous ou à gauche ;
- les chiffres écrits case par case sont réunis, et huit chiffres d'un champ de type date donnent une date (jj/mm/aaaa) ;
- jour, mois et année dans trois cases sont lus sans être proposés, et réunis dans un champ composé « Date » ;
- une croix dans une case coche le libellé le plus proche de cette case. Les options cochées d'une rubrique sont proposées dans un champ « Cases cochées » ;
- un libellé imprimé deux fois dans une rubrique est numéroté (« Commune #2 ») ;
- une rubrique vide dans le document reprend les libellés identiques d'une autre rubrique.

Le bas de page (lieu, date et signature) n'a en général pas de bandeau : ses valeurs sont rattachées à la dernière rubrique. Mettez ces champs sur « Ignoré » s'ils ne servent pas.

### Formulaires PDF à champs

D'autres formulaires sont des PDF à remplir, dont chaque champ a un nom (« 11_Nom », « Case à cocher 24 »). Leurs valeurs ne font pas partie du texte de la page : MarkNeurone lit directement les champs. Le nom d'un champ ne change pas d'un exemplaire à l'autre du même formulaire, c'est lui que le modèle retient :

- chaque titre numéroté de premier niveau (« 1. », « 2. ») ouvre une rubrique ; les sous-titres (« 1.1. », « 1.2. ») restent dans leur rubrique ;
- le libellé imprimé à gauche du champ, ou à défaut au-dessus, donne le nom de la propriété ;
- dans un tableau, la propriété reprend le libellé de la ligne et celui de la colonne (« État · Montant TTC ») ;
- un groupe de boutons (Madame, Monsieur) donne l'option choisie, sous le nom de la question qui le précède ;
- les cases isolées cochées d'une rubrique sont réunies dans « Cases cochées » ;
- une adresse électronique en deux champs, de part et d'autre d'un « @ » imprimé, est réunie en un champ composé « Courriel » ;
- les champs vides dans l'exemplaire analysé sont listés comme ignorés, prêts à être activés.

Le passage associé à une valeur est son libellé imprimé, puisque la valeur elle-même n'est pas dans le texte de la page. Les libellés du document absents du modèle y apparaissent comme ignorés.

### Fiches en colonnes

Certaines fiches sont mises en page en colonnes : chaque libellé est à gauche de sa valeur, parfois sur deux lignes, et deux ou trois paires se partagent une même rangée. C'est le cas des fiches imprimées depuis une page web et de nombreux extraits de registre. Lorsque les libellés sont écrits dans une police à part et que des rangées portent deux paires, l'éditeur choisit de lui-même cette lecture. Sinon, choisissez « En colonnes » dans la section « Lecture » de l'éditeur, ou indiquez `"layout": "columns"` dans le fichier de modèle :

- chaque titre de rubrique ouvre une rubrique ;
- une rubrique donne un seul élément, ou un élément à chaque fois que revient le libellé choisi dans « Un élément commence à » (les associés d'une société, chacun commençant par « Nom ») ;
- un libellé peut tenir sur deux lignes alignées à gauche (« Date de la dernière » puis « révision : ») : un clic sur l'une des deux lignes propose le libellé entier ;
- une valeur est rattachée au libellé le plus proche à sa gauche, sur sa rangée ;
- un libellé et sa valeur écrits l'un à la suite de l'autre, sans deux-points, sont séparés là où la police change (« Numéro » puis le numéro en gras) ;
- une valeur écrite sur plusieurs lignes, comme une adresse, est lue en entier : les lignes placées juste sous elle, au même alignement et sans libellé sur leur rangée, la continuent ;
- dans un tableau, une valeur est rattachée à l'en-tête de sa colonne. Si le tableau a plusieurs rangées, les valeurs d'une même colonne sont réunies : relisez-les avant de valider ;
- une mention écrite sous un libellé, dans la colonne des libellés, n'est pas ajoutée à sa valeur.

Ces fiches se lisent uniquement d'après les libellés du modèle : un libellé absent du modèle n'est pas proposé. Le modèle garde donc aussi les libellés non repris, pour que leur texte ne soit pas pris pour la suite d'une valeur voisine. La première lecture peut réunir en un seul libellé deux libellés placés l'un sous l'autre lorsque seul le second se termine par deux-points : corrigez alors le libellé dans le fichier de modèle.

## Format du fichier de modèle

Un modèle est un fichier JSON. MarkNeurone n'en fournit aucun : chaque service décrit les formulaires qu'il reçoit, avec l'éditeur ou à la main.

Les libellés sont comparés sans tenir compte des majuscules, des accents, des espaces en trop ni des deux-points finaux. La valeur peut se trouver sous son libellé ou sur la même ligne après deux-points (« Nom : Camille ARNOUX »), y compris dans une liste à tirets (« - Date du dépôt : 21/09/2026 »). Elle peut aussi se trouver à droite de son libellé, sur la même ligne, sans deux-points, lorsque le libellé est écrit dans une autre police que la valeur, comme dans un extrait Kbis (libellés en italique dans la colonne de gauche). Une valeur longue continue alors sur les lignes suivantes qui commencent dans la même colonne.

Exemple :

```json
{
  "id": "fiche-signalement",
  "name": "Fiche de signalement",
  "signature": ["Fiche de signalement", "Faits signalés"],
  "documentLink": "mentionné dans",
  "empty": ["Non renseigné", "Sans objet"],
  "document": {
    "fields": [
      { "label": "Référence", "property": "Référence" },
      { "label": "Date de la fiche", "property": "Date", "type": "date" }
    ]
  },
  "sections": [
    {
      "id": "faits",
      "title": "Faits signalés",
      "block": {
        "startsWith": "Qualification",
        "element": { "tag": "Fait", "label": "{Qualification} {Période|date}" },
        "fields": [
          { "label": "Qualification", "property": "Qualification" },
          { "label": "Période", "event": "{Qualification}" },
          { "label": ["Adresse", "Lieu"], "property": "Adresse" }
        ]
      }
    },
    {
      "id": "personnes",
      "title": "Personnes concernées",
      "block": {
        "startsWith": "Nom",
        "element": { "tag": "Personne", "label": "{Nom}" },
        "fields": [
          { "label": "Date de naissance", "property": "Date de naissance", "type": "date" },
          { "label": "Téléphone", "property": "Téléphone" }
        ],
        "links": [{ "to": "faits", "label": "concernée par" }]
      }
    },
    {
      "id": "objets",
      "title": "Objets",
      "block": { "startsWith": "*", "element": { "tag": null, "label": null }, "free": true }
    },
    { "id": "recit", "title": "Récit", "text": true, "note": true }
  ]
}
```

| Clé | Rôle |
| --- | --- |
| `id`, `name` | Identifiant et nom du modèle. Importer un modèle de même identifiant remplace le précédent |
| `signature` | Textes qui doivent tous figurer sur la première page pour que le modèle soit proposé |
| `empty` | Valeurs ignorées. Une valeur faite seulement de X (texte masqué) l'est aussi |
| `ignore` | Facultatif. Débuts de ligne que l'éditeur ne signale pas comme non lus (pied de page, date d'édition). Sans effet sur la lecture du document |
| `document.fields` | Informations générales, ajoutées comme propriétés de l'élément qui porte le document. Elles sont lues partout hors des blocs à libellés, y compris dans une rubrique de texte ou entre les objets d'un bloc libre |
| `sections[].title` | Titre de la rubrique, tel qu'il figure dans le document. Une liste est acceptée pour plusieurs formulations |
| `sections[].start` | `true`, à la place de `title` : la rubrique va du début du document au premier titre. Une seule par modèle. Pour un document sans titre, ou dont les éléments sont décrits avant le premier titre |
| `block.startsWith` | Libellé qui ouvre un nouveau bloc. `*` ouvre un bloc à chaque ligne commençant par un astérisque ou un tiret. Facultatif dans une fiche en colonnes : sans lui, la rubrique donne un seul bloc |
| `block.element` | Tag et nom proposés pour l'élément du bloc. `{Libellé}` reprend la valeur d'un champ, désigné par son libellé ou par le nom de sa propriété. `{Libellé\|date}` ne garde que la première date de la valeur, `{Libellé\|line}` sa première ligne lorsqu'elle est écrite sur plusieurs (un nom suivi de la date et du lieu de naissance) |
| `fields[].label` | Libellé du champ, ou liste de formulations |
| `fields[].property` | Nom de la propriété créée. `type` vaut `text` (par défaut), `date`, `number` ou `boolean` |
| `fields[].event` | La valeur est une date ou une période : elle devient un événement de l'élément, nommé selon ce modèle de nom |
| `block.free` | Bloc sans libellés : son texte est proposé comme nom d'élément, et les paires « Clé : valeur » qu'il contient comme propriétés. Un bloc commence à chaque ligne à puce, à la première ligne sous un libellé (« Objets perdus ») et à chaque ligne précédée d'un espace vide. Une ligne qui suit directement la précédente continue le même bloc |
| `block.links` | Liens proposés vers les éléments créés depuis la rubrique indiquée par `to`. Le nom du lien peut reprendre une valeur du bloc : `"{Qualité} de"` donne « Président de » |
| `text` | Rubrique de texte libre : rien n'y est proposé, les suggestions habituelles s'y appliquent. Avec `"note": true`, tout son texte est proposé pour la note de l'élément qui porte le document. Avec `property`, comme propriété du document sous ce nom |
| `documentLink` | Nom du lien proposé de chaque élément créé vers l'élément qui porte le document |
| `layout` | `"positional"` pour un formulaire à cases : lecture d'après la position, un bloc par rubrique, sans `startsWith`. `"fields"` pour un PDF à champs : les libellés des champs du modèle sont les noms des champs du PDF. `"columns"` pour une fiche en colonnes : chaque libellé à gauche de sa valeur, sur une ou deux lignes, ou en tête de colonne au-dessus ; un bloc par rubrique, ou un bloc par occurrence de `block.startsWith` |
| `fields[].addTo` | Sur un champ du document : sa valeur va à l'élément d'une rubrique en blocs, désignée par son `id`, et non à l'élément qui porte le document. Pour une fiche qui décrit une personne ou un véhicule dont les informations sont réparties entre plusieurs rubriques. La valeur rejoint le dernier bloc de cette rubrique placé avant elle dans le document, sinon le premier. Une rubrique de texte avec `property` accepte aussi `addTo` |
| `fields[].offer` | `false` : le champ est lu, pour le nom ou un champ composé, mais pas proposé |
| `fields[].checked` | `false` : la valeur est proposée décochée dans la fiche, à prendre ou à laisser. Les informations non reprises d'un modèle fait depuis l'éditeur sont exportées ainsi |
| `fields[].value` | Champ composé d'autres champs, nommé par `property` : `"{Jour}/{Mois}/{Année}"` |
| `fields[].checks` | `true` : formulaire à cases, les options cochées de la rubrique, nommées par `property` |
| `fields[].labelIsValue` | `true` : le libellé imprimé est la valeur. Pour une qualité écrite seule sur sa ligne, qui ouvre un bloc (« Président », « Gérant ») : le champ liste les qualités possibles, que `block.startsWith` reprend |

À l'import, les parties invalides du modèle sont écartées et nommées dans un message.

## Conseils

- **Distinguer les blocs semblables.** Lorsque plusieurs faits portent la même qualification, ajoutez au nom un champ qui les distingue, par exemple la commune ou la date de début : `"{Qualification} {Commune}"` ou `"{Qualification} {Période|date}"`. Sans cela, ils créent des éléments de même nom, et le second proposera le premier comme candidat.
- **Décrire toutes les rubriques.** Une rubrique absente du modèle est en général reconnue à la police de son titre et ignorée. Si le formulaire utilise une seule police, déclarez-la comme rubrique de texte pour qu'elle ne soit pas rattachée au bloc précédent.
- **Titre suivi d'une date.** Un titre de rubrique suivi de deux-points et d'une valeur sur la même ligne (« Dernière adresse connue : 14 mars 2026 ») ouvre bien la rubrique. La valeur qui suit le titre n'est pas lue.
- **Libellés imprévus.** Dans un bloc, un libellé absent du modèle est reconnu à sa police (les formulaires écrivent en général les libellés en gras ou en italique) et proposé décoché, sous son propre nom.
- **Plusieurs objets sous un même libellé.** Dans une liste sans puces, les objets sont séparés par l'espace vide que le formulaire laisse entre eux. Si deux objets sont fusionnés en un seul bloc, écartez-le et surlignez chaque objet à la main.

# Exemples de modèles de formulaire

Modèles de formulaire prêts à importer dans MarkNeurone, chacun accompagné d'un exemplaire rempli avec des données fictives pour l'essayer.

| Modèle | Formulaire | Lecture |
| --- | --- | --- |
| `cerfa-13750.model.json` | Cerfa 13750*07, demande de certificat d'immatriculation d'un véhicule | Formulaire à cases : valeurs écrites dans les cases, libellés imprimés dessous |
| `cerfa-15776.model.json` | Cerfa 15776*02, certificat de cession d'un véhicule d'occasion | Formulaire à cases : le véhicule, l'ancien et le nouveau propriétaire, la date et l'heure de la cession |
| `cerfa-15459.model.json` | Cerfa 15459*02, autorisation de travaux sur monuments historiques et demande de subvention | PDF à champs : valeurs rangées dans les champs du formulaire |
| `kbis.model.json` | Extrait Kbis du registre du commerce et des sociétés | Formulaire à libellés : libellé à gauche, valeur à droite sur la même ligne ; un bloc par dirigeant, nommé par sa qualité (« Président de ») |
| `pappers-extrait-rne.model.json` | Extrait Pappers du registre national des entreprises (personne morale) | Formulaire à libellés : libellé et valeur côte à côte, une rubrique par rôle de dirigeant |

Pour essayer un modèle :

1. ajoutez l'exemplaire fictif (`cerfa-13750-exemple-fictif.pdf`, `cerfa-15776-exemple-fictif.pdf`, `cerfa-15459-exemple-fictif.pdf` ou `kbis-exemple-fictif.pdf`) à un élément d'un dossier ZeroNeurone et ouvrez-le avec MarkNeurone ;
2. dans le lecteur, le bouton formulaire ouvre la liste des modèles : « Importer un modèle », puis choisissez le fichier JSON ;
3. ouvrez le formulaire et validez les blocs proposés.

Les exemplaires du 13750, du 15776 et du Kbis se suivent. Le 15776 cède à Julien MARTINEAU le véhicule qu'il fait immatriculer avec le 13750, et le vendeur est la société décrite par le Kbis. Lus l'un après l'autre dans le même dossier, ils proposent les éléments déjà créés comme candidats : le véhicule, l'acheteur, la société.

Dans le 15776 et le Kbis, le tag de l'ancien et du nouveau propriétaire, et celui des dirigeants, est laissé vide : ce peut être une personne ou une société. Choisissez-le dans la fiche du bloc.

Les noms de propriétés, les tags et les liens de ces modèles sont des choix d'exemple : adaptez-les dans l'éditeur de modèle (crayon en haut du panneau du formulaire). Voir la page [Formulaires](../../user_doc/content/fr/formulaires.md) de la documentation.

Le modèle Pappers n'a pas d'exemplaire fourni : il se lit sur n'importe quel extrait téléchargé depuis pappers.fr. Il propose la société, puis chaque dirigeant, associé ou commissaire aux comptes lié à la société par son rôle (« Administrateur », « Directeur général »...) ; l'adresse de l'établissement et les mentions du greffe vont dans la note de l'élément qui porte le document. Un rôle absent du modèle est ignoré : ajoutez sa rubrique dans l'éditeur.

Les personnes, sociétés, adresses et numéros des exemplaires sont fictifs. Les numéros SIREN et SIRET ont une clé valide mais ne sont attribués à aucune entreprise. L'extrait Kbis porte la mention « Exemple fictif » et n'a aucune valeur.

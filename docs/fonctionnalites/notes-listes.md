# Notes & Listes — première version

Fonction native désactivée par défaut, développée sur Cornelius 0.4.1 (7b31649). Le contrat d'addons v1 ne permet pas les outils d'écriture ni un stockage SQLite autonome. Cette fonctionnalité ajoute donc des outils et un panneau natifs, pas un addon externe.

## Réglages

Dans Administration → Modules → Notes & Listes, activer les commandes vocales. Pour le push, conserver une connexion Home Assistant active et autorisée. Actualiser les notifications pour détecter les entités notify.* et vérifier que notify.send_message est disponible. Sélectionner une entité, renseigner un alias unique et associer un profil pour « mon téléphone ». Tester la notification. Les alias `moi` et `tous` sont réservés. Aucun jeton supplémentaire. Les anciens services ne sont pas appelés : si un ancien destinataire est non détecté, sélectionner son entité moderne. Seules les cibles configurées par un administrateur peuvent recevoir les notes dictées.

Pour le courriel, régler et activer le module E-mail existant, avec les destinataires autorisés. Un destinataire à la fois par e-mail. Pour envoyer sur tous les téléphones en une demande, utiliser le push. L'envoi requiert une personne reconnue. Une liste familiale peut être consultée et modifiée par les personnes non reconnues ; ne pas y conserver de données privées. Les notes personnelles et listes personnelles requièrent un profil actif. L'administration, protégée par les droits administrateur existants, voit toutes les données. Ne pas exposer l'administration à un utilisateur non autorisé.

## Essais vocaux

- « Ajoute deux litres de lait à la liste de courses. » La liste Courses est créée au premier ajout. Une quantité répétée remplace la précédente, elle ne s'additionne pas. Un article coché puis ajouté revient dans les achats à faire.
- « Crée une liste familiale Bricolage. » Puis « Ajoute des vis M8 à Bricolage. »
- « Qu'est-ce qu'il reste à acheter dans Courses ? »
- « Coche le lait dans Courses. » / « Retire le lait de Courses. »
- « Prends une note personnelle intitulée Garage : appeler vendredi. » / « Relis ma note Garage. »
- « Envoie la liste Courses sur mon téléphone par notification. »
- « Envoie la liste Courses sur tous les téléphones par notification. »
- « Envoie ma note Garage par e-mail à [destinataire configuré]. »

## Stockage et limites

Notes et listes dans la base SQLite de Cornelius. Une migration s'ajoute à la fin de la liste des migrations ; le mécanisme de sauvegarde existant s'applique. Une suppression de profil supprime ses notes et listes, pas les données du foyer. Sauvegarder la base hors production avant toute intégration. Ne pas ouvrir une base migrée avec un cœur plus ancien : restaurer la sauvegarde correspondante pour revenir en arrière.

Le panneau d'administration consulte les données et coche/décoche les articles ; cliquer sur Actualiser après une commande vocale. Les cartes vocales existantes montrent cinq lignes au plus. Les notifications contiennent un instantané des articles non cochés, et le succès indique uniquement l'acceptation par Home Assistant, non la lecture ou la réception confirmée sur le téléphone. La synchronisation `todo.*` Home Assistant, les cases à cocher sur les téléphones et les miroirs, le vidage complet, l'historique et l'envoi automatique ne font pas partie de cette version. Les envois sont limités à 1500 caractères et 20 destinations par heure glissante. Les notes sont des textes de 1000 caractères au plus. Le contenu envoyé est lu en base, jamais reconstruit par le modèle.

## Validation

Sur le dépôt complet, avec Node 24 et les dépendances du projet : `npm run check`, `npx tsx --test tests/notes-lists.test.ts`, `npm test`, `npm run build`. Ensuite vérifier le démarrage, l'administration, les profils, les commandes vocales, les notifications sur chaque téléphone et la non-régression des autres fonctionnalités sur une instance de test. L'archive de développement ne contenait pas les dépendances, la configuration Vite complète ni les scripts du dépôt ; le contrôle global doit se faire dans le dépôt d'origine. Ne pas déployer sur la branche consolidée avant validation de la migration et résolution des éventuels conflits.

## Listes de courses et de tâches Home Assistant

Créer les entités todo dans Home Assistant (Shopping List, Local To-do ou autre intégration compatible). Dans Notes & Listes, créer une liste locale vide par la voix si nécessaire, puis associer une entité existante à la liste et confirmer le transfert. Une entité ne peut être associée qu'une fois. L'administrateur doit vérifier les droits d'accès Home Assistant, surtout pour les listes personnelles. Les données locales d'origine sont conservées en archive mais ne sont plus lues ni modifiées après association. En cas d'import incomplet, vérifier les articles côté Home Assistant avant de réessayer ; aucun article local n'est effacé.

Les articles liés sont lus via todo.get_items avec return_response, ajoutés via todo.add_item, cochés ou décochés via todo.update_item, supprimés via todo.remove_item. Les quantités sont encodées dans le libellé séparées par un tiret long. La lecture des articles cochés et non cochés est disponible par la voix. Pas de cache ni de repli sur les données locales en cas de panne. Les notes et notifications restent indépendantes. La création d'entités todo et la gestion des droits restent dans Home Assistant.

### Modifier une association existante

Sélectionner la liste Cornelius déjà associée, puis une autre entité todo disponible et non associée. Confirmer le changement sans transfert. Les articles de chacune des listes Home Assistant restent intacts ; Cornelius consulte désormais la nouvelle entité. Le profil de la liste reste inchangé. Aucun retour aux données SQLite archivées. L'ancienne entité redevient disponible pour une autre association.

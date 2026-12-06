<?php
/**
 * Mon Montage – reprise des anciens articles faits avec Elementor
 *
 * À ajouter une fois dans WordPress avec l'extension « Code Snippets » (Snippets › Ajouter), réglé sur
 * « Exécuter le code partout », SANS la première ligne « <?php ».
 *
 * Permet au programme Mon Montage (Apps Script, compte autorisé à modifier les articles) de lire et de changer le
 * réglage « affiché par Elementor » d'un article : quand un ancien article est remis au modèle Mon Montage, son
 * affichage Elementor est coupé pour que le nouveau contenu s'affiche. Les données Elementor ne sont pas effacées :
 * la fonction annulerRepriseArticle rétablit l'affichage Elementor.
 */
add_action('init', function () {
	register_post_meta('post', '_elementor_edit_mode', array(
		'show_in_rest'  => true,
		'single'        => true,
		'type'          => 'string',
		'auth_callback' => function () {
			return current_user_can('edit_posts');
		},
	));
});

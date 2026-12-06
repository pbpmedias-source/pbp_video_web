<?php
/**
 * Mon Montage – « Village en images » : code court [village_mon_montage]
 *
 * À ajouter une fois dans WordPress avec l'extension « Code Snippets » (Extensions › Ajouter › « Code Snippets »),
 * réglé sur « Exécuter le code partout ». Puis, dans la page Elementor « Village en images », ajoutez un widget
 * « Code court » contenant : [village_mon_montage]
 *
 * Le code affiche le contenu de la page privée « village-en-images-contenu-mon-montage », tenue à jour par le programme
 * Mon Montage : une section par article en ligne (titre et 6 photos au plus), sous le titre de son mois.
 */
add_shortcode('village_mon_montage', function () {
	$page = get_page_by_path('village-en-images-contenu-mon-montage', OBJECT, 'page');
	if (!$page || trim($page->post_content) === '') {
		return '';
	}
	// Styles des blocs WordPress (galerie, images), parfois absents d'une page Elementor.
	wp_enqueue_style('wp-block-library');
	$html = do_shortcode(do_blocks($page->post_content));
	$css = '<style>'
		. '.village-mon-montage .wp-block-gallery{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 24px}'
		. '.village-mon-montage .wp-block-gallery .wp-block-image{flex:1 1 calc(33.333% - 8px);margin:0;min-width:140px}'
		. '.village-mon-montage .wp-block-gallery img{width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;display:block}'
		. '.village-mon-montage figcaption{font-size:13px;line-height:1.35;margin-top:4px}'
		. '.village-mon-montage h3{margin:20px 0 10px}'
		. '</style>';
	return $css . '<div class="village-mon-montage">' . $html . '</div>';
});

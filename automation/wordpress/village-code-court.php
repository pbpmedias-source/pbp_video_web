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
 * Les photos sont de petites vignettes ; un appui ouvre la photo en grand, et toutes les photos de la page défilent
 * (glisser du doigt, flèches à l'écran ou du clavier, ▶ = diaporama automatique ; Échap ou × pour fermer).
 */
add_shortcode('village_mon_montage', function () {
	$page = get_page_by_path('village-en-images-contenu-mon-montage', OBJECT, 'page');
	if (!$page || trim($page->post_content) === '') {
		return '';
	}
	// Styles des blocs WordPress (galerie, images), parfois absents d'une page Elementor.
	wp_enqueue_style('wp-block-library');
	$html = do_shortcode(do_blocks($page->post_content));
	// La visionneuse d'Elementor ne doit pas s'ouvrir à la place de celle-ci.
	$html = str_replace('<a href=', '<a data-elementor-open-lightbox="no" href=', $html);

	$css = <<<'CSS'
<style>
.village-mon-montage h3{margin:20px 0 8px}
.village-mon-montage .wp-block-gallery{display:flex!important;flex-wrap:wrap;gap:6px!important;margin:0 0 24px!important;padding:0}
.village-mon-montage .wp-block-gallery figure.wp-block-image{width:96px!important;height:96px;flex:0 0 96px!important;margin:0!important;overflow:hidden;border-radius:4px}
.village-mon-montage .wp-block-gallery figure.wp-block-image a{display:block;width:100%;height:100%;cursor:zoom-in}
.village-mon-montage .wp-block-gallery img{width:100%!important;height:100%!important;object-fit:cover;display:block;transition:opacity .15s}
.village-mon-montage .wp-block-gallery a:hover img{opacity:.85}
.village-mon-montage .wp-block-gallery figcaption{display:none!important}
.mmv-lb{position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.97);display:flex;flex-direction:column}
.mmv-lb[hidden]{display:none}
.mmv-track{flex:1;display:flex;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;scrollbar-width:none;overscroll-behavior:contain}
.mmv-track::-webkit-scrollbar{display:none}
.mmv-slide{flex:0 0 100%;scroll-snap-align:center;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:48px 12px 16px;box-sizing:border-box}
.mmv-slide img{max-width:100%;max-height:calc(100% - 40px);object-fit:contain;display:block}
.mmv-slide p{color:#eee;font-size:14px;line-height:1.4;margin:10px 0 0;text-align:center;max-width:800px}
.mmv-lb button{position:absolute;background:rgba(0,0,0,.45);color:#fff;border:0;border-radius:50%;width:44px;height:44px;font-size:26px;line-height:44px;padding:0;cursor:pointer}
.mmv-close{top:8px;right:8px}
.mmv-play{top:8px;left:8px;font-size:18px!important}
.mmv-slide h4{color:#fff;font-size:15px;margin:0 0 8px;text-align:center;font-weight:600}
.mmv-prev{left:8px;top:50%;transform:translateY(-50%)}
.mmv-next{right:8px;top:50%;transform:translateY(-50%)}
.mmv-count{position:absolute;top:18px;left:0;right:0;text-align:center;color:#ccc;font-size:14px;pointer-events:none}
@media (hover:none){.mmv-prev,.mmv-next{display:none}}
</style>
CSS;

	$js = <<<'JS'
<script data-no-optimize="1" data-no-defer="1" data-cfasync="false" nowprocket>
(function () {
  if (window.mmvVillage) return; window.mmvVillage = true;
  var lb, track, count, prev, next, play, timer = null, opened = false;
  function build() {
    lb = document.createElement('div'); lb.className = 'mmv-lb'; lb.hidden = true;
    lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-modal', 'true'); lb.setAttribute('aria-label', 'Photos');
    lb.innerHTML = '<div class="mmv-track"></div><div class="mmv-count"></div>' +
      '<button type="button" class="mmv-prev" aria-label="Photo précédente">‹</button>' +
      '<button type="button" class="mmv-next" aria-label="Photo suivante">›</button>' +
      '<button type="button" class="mmv-close" aria-label="Fermer">×</button>' +
      '<button type="button" class="mmv-play" aria-label="Lancer le diaporama">▶</button>';
    document.body.appendChild(lb);
    track = lb.querySelector('.mmv-track'); count = lb.querySelector('.mmv-count');
    prev = lb.querySelector('.mmv-prev'); next = lb.querySelector('.mmv-next');
    prev.onclick = function () { stop(); go(-1) }; next.onclick = function () { stop(); go(1) };
    play = lb.querySelector('.mmv-play'); play.onclick = function () { timer ? stop() : start() };
    lb.querySelector('.mmv-close').onclick = function () { close(true) };
    track.addEventListener('scroll', update, { passive: true });
    // Appui à côté de la photo : fermeture.
    track.addEventListener('click', function (e) { if (e.target.classList.contains('mmv-slide')) close(true) });
    document.addEventListener('keydown', function (e) {
      if (!opened) return;
      if (e.key === 'Escape') close(true);
      else if (e.key === 'ArrowLeft') { stop(); go(-1) }
      else if (e.key === 'ArrowRight') { stop(); go(1) }
      else if (e.key === ' ') { e.preventDefault(); timer ? stop() : start() }
    });
    // Bouton « retour » du téléphone : ferme la visionneuse au lieu de quitter la page.
    window.addEventListener('popstate', function () { if (opened) close(false) });
  }
  function index() { return Math.round(track.scrollLeft / Math.max(1, track.clientWidth)) }
  function update() {
    var n = track.children.length, i = index();
    count.textContent = n > 1 ? (i + 1) + ' / ' + n : '';
    prev.style.visibility = i > 0 ? 'visible' : 'hidden';
    next.style.visibility = i < n - 1 ? 'visible' : 'hidden';
    play.style.visibility = n > 1 ? 'visible' : 'hidden';
  }
  function go(d) { track.scrollTo({ left: (index() + d) * track.clientWidth, behavior: 'smooth' }) }
  function open(links, start) {
    if (!lb) build();
    track.innerHTML = '';
    links.forEach(function (a) {
      var fig = a.closest('figure'), cap = fig && fig.querySelector('figcaption'), img = a.querySelector('img');
      var s = document.createElement('div'); s.className = 'mmv-slide';
      var group = a.closest('.wp-block-group'), h = group && group.querySelector('h3');
      if (h && h.textContent.trim()) { var t = document.createElement('h4'); t.textContent = h.textContent.trim(); s.appendChild(t) }
      var big = document.createElement('img'); big.src = a.getAttribute('href'); big.alt = img ? img.alt : '';
      big.loading = 'lazy'; s.appendChild(big);
      if (cap && cap.textContent.trim()) { var p = document.createElement('p'); p.textContent = cap.textContent.trim(); s.appendChild(p) }
      track.appendChild(s);
    });
    lb.hidden = false; opened = true;
    document.documentElement.style.overflow = 'hidden';
    track.scrollLeft = start * track.clientWidth;
    update();
    try { history.pushState({ mmv: 1 }, '') } catch (e) {}
    lb.querySelector('.mmv-close').focus();
  }
  // Diaporama automatique : photo suivante toutes les 4 s, retour au début après la dernière.
  function start() {
    play.textContent = '❚❚'; play.setAttribute('aria-label', 'Arrêter le diaporama');
    timer = setInterval(function () {
      var n = track.children.length;
      if (index() >= n - 1) track.scrollTo({ left: 0, behavior: 'smooth' }); else go(1);
    }, 4000);
  }
  function stop() {
    if (timer) clearInterval(timer); timer = null;
    if (play) { play.textContent = '▶'; play.setAttribute('aria-label', 'Lancer le diaporama') }
  }
  function close(back) {
    if (!opened) return;
    stop();
    opened = false; lb.hidden = true; track.innerHTML = '';
    document.documentElement.style.overflow = '';
    if (back) { try { if (history.state && history.state.mmv) history.back() } catch (e) {} }
  }
  // Phase de capture : la visionneuse du thème ou d'Elementor ne reçoit pas le clic.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('.village-mon-montage .wp-block-gallery a');
    if (!a) return;
    e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    // Toutes les photos de la page, dans l'ordre : le diaporama passe d'un article à l'autre.
    var links = Array.prototype.slice.call(document.querySelectorAll('.village-mon-montage .wp-block-gallery a'));
    open(links, Math.max(0, links.indexOf(a)));
  }, true);
})();
</script>
JS;

	return $css . '<div class="village-mon-montage">' . $html . '</div>' . $js;
});

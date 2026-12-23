// Home page, the slideshow on the hero's TV: moves on by itself until the
// visitor pauses it, picks a game or swipes, and waits while the keyboard is on
// a picture or a game's button. Starts paused under reduced motion.
(function () {
  var track = document.querySelector('.slides');
  var picker = document.querySelector('.picker');
  if (!track || !picker) return;
  var slides = track.querySelectorAll('.slide');
  var tabs = picker.querySelectorAll('[data-slide]');
  var pause = picker.querySelector('.picker__pause');
  var phones = document.querySelector('.phones');
  var names = phones.querySelectorAll('text');
  var calm = matchMedia('(prefers-reduced-motion: reduce)');
  var current = 0;
  var touching = false;
  var timer;
  var renaming;
  // The slide a move is on its way to; those it passes don't count. Dropped
  // once anything else moves the row.
  var target = null;

  function go(i) {
    // Already there: no scroll event would come to drop it.
    target = Math.round(track.scrollLeft / track.clientWidth) === i ? null : i;
    track.scrollTo({ left: i * track.clientWidth, behavior: calm.matches ? 'auto' : 'smooth' });
  }
  function play(on) {
    clearInterval(timer);
    timer = on ? setInterval(function () {
      if (!document.hidden && !document.querySelector('.trailer[open], .slides:focus-visible, [data-slide]:focus-visible')) go((current + 1) % slides.length);
    }, 6000) : null;
    picker.classList.toggle('is-paused', !on);
    pause.setAttribute('aria-label', pause.getAttribute(on ? 'data-pause' : 'data-play'));
  }

  // The scroll position is the one truth, whoever moved it.
  track.addEventListener('scroll', function () {
    if (touching) play(false);
    var i = Math.round(track.scrollLeft / track.clientWidth);
    if (target !== null && i !== target) return;
    target = null;
    if (i === current || !slides[i]) return;
    current = i;
    phones.setAttribute('data-slide', i);
    phones.classList.add('is-changing');
    clearTimeout(renaming);
    renaming = setTimeout(function () {
      slides[i].getAttribute('data-players').split(',').forEach(function (name, n) { names[n].textContent = name; });
      phones.classList.remove('is-changing');
    }, calm.matches ? 0 : 200);
    tabs.forEach(function (tab, n) {
      if (n === i) tab.setAttribute('aria-current', 'true');
      else tab.removeAttribute('aria-current');
    });
  }, { passive: true });
  tabs.forEach(function (tab, i) {
    tab.addEventListener('click', function () { play(false); go(i); });
  });
  pause.addEventListener('click', function () { play(!timer); });
  ['touchstart', 'wheel', 'keydown'].forEach(function (type) {
    track.addEventListener(type, function () { target = null; }, { passive: true });
  });
  // Only what moves the row sideways stops it: a swipe or a wheel down the page
  // often starts on the TV too.
  track.addEventListener('touchstart', function () { touching = true; }, { passive: true });
  ['touchend', 'touchcancel'].forEach(function (type) {
    track.addEventListener(type, function () { touching = false; });
  });
  track.addEventListener('wheel', function (ev) {
    if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) play(false);
  }, { passive: true });
  track.addEventListener('keydown', function (ev) {
    if (/^(Arrow(Left|Right)|Home|End)$/.test(ev.key)) play(false);
  });
  // A resize in the middle of a move would leave the TV between two games.
  addEventListener('resize', function () {
    target = null;
    track.scrollTo({ left: current * track.clientWidth, behavior: 'instant' });
  });

  picker.hidden = false;
  play(!calm.matches);
})();

// A click on a game's picture plays its trailer over the page. The video is only
// fetched then, and dropped again when the player closes.
(function () {
  var box = document.querySelector('.trailer');
  if (!box || !box.showModal) return;
  var video = box.querySelector('video');

  document.addEventListener('click', function (ev) {
    var link = ev.target.closest('.game__play');
    if (!link || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    ev.preventDefault();
    box.setAttribute('aria-label', link.getAttribute('aria-label'));
    video.poster = link.parentNode.querySelector('.game__art').currentSrc;
    video.src = link.href;
    box.showModal();
    var playing = video.play();
    // Refused autoplay leaves the controls to start it.
    if (playing) playing.catch(function () {});
  });
  // The dialog is only as big as the video, so a click on itself is beside it.
  box.addEventListener('click', function (ev) {
    if (ev.target === box || ev.target.closest('.trailer__close')) box.close();
  });
  box.addEventListener('close', function () {
    video.pause();
    video.removeAttribute('src');
    video.load();
  });
})();

// Holds the scan drawing (home.css, Motion) on its first frame,
// then plays it once it is well into view.
(function () {
  var art = document.querySelector('.how__art');
  if (!art) return;
  art.classList.add('is-armed');
  new IntersectionObserver(function (entries, io) {
    if (!entries[0].isIntersecting) return;
    art.classList.add('is-in');
    io.disconnect();
  }, { threshold: 0.6 }).observe(art);
})();

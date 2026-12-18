var api = window.CineMind && window.CineMind.api;
var utils = window.CineMind && window.CineMind.utils;
var components = window.CineMind && window.CineMind.components;
var cfg = window.CineMind && window.CineMind.config;

async function initHome() {
  // Ask for the movies straight away; the settings file loads alongside, not before.
  const homepageRequest = api.getHomepage();
  homepageRequest.catch(() => {});
  const configReady = cfg.loadConfig().catch(() => {});

  const heroContainer = document.getElementById('hero-container');
  const sectionsContainer = document.getElementById('sections-container');
  if (!heroContainer || !sectionsContainer) return;


  try {
    // Render from the homepage response first. Only request separate feeds
    // when the homepage payload does not contain them.
    const homepageResponse = await homepageRequest;
    const homepageData = homepageResponse?.data || {};
    const needsHot = !homepageData.hotMoviesSeries?.movie?.length || !homepageData.hotMoviesSeries?.series?.length;
    const needsTrending = !homepageData.trending?.subjectList?.length;

    const [hotResult, trendingResult] = await Promise.all([
      needsHot ? api.getHotMoviesSeries().catch(() => ({ data: {} })) : Promise.resolve({ data: {} }),
      needsTrending ? api.getTrending(0, 18).catch(() => ({ data: {} })) : Promise.resolve({ data: {} })
    ]);

    const hotData = hotResult?.data || {};
    const trendingData = trendingResult?.data || {};
    const mergedData = {
      ...homepageData,
      hotMoviesSeries: {
        movie: homepageData.hotMoviesSeries?.movie?.length ? homepageData.hotMoviesSeries.movie : (hotData.movie || []),
        series: homepageData.hotMoviesSeries?.series?.length ? homepageData.hotMoviesSeries.series : (hotData.tv || hotData.series || [])
      },
      trending: {
        subjectList: homepageData.trending?.subjectList?.length ? homepageData.trending.subjectList : (trendingData.subjectList || [])
      }
    };

    if (!mergedData.hotMoviesSeries.movie.length && !mergedData.hotMoviesSeries.series.length && !mergedData.trending.subjectList.length && !mergedData.homeList?.length && !mergedData.topPickList?.length) {
      throw new Error('No movie data is available right now. Please try again later.');
    }
    renderHomepage(mergedData);
    configReady.then(() => {});
  } catch (err) {
    console.error('Homepage error:', err);
    heroContainer.innerHTML = components.errorState(err.message, initHome);
    sectionsContainer.innerHTML = '';
  }
}

function renderHomepage(data) {
  const heroContainer = document.getElementById('hero-container');
  const sectionsContainer = document.getElementById('sections-container');
  if (!heroContainer || !sectionsContainer) return;

  heroContainer.innerHTML = '';
  sectionsContainer.innerHTML = '';

  const banner = data.banner;
  const operatingList = data.operatingList || [];
  const hotMoviesSeries = data.hotMoviesSeries;
  const trending = data.trending;
  const topPickList = data.topPickList || [];
  const homeList = data.homeList || [];

  const bannerItems = (banner && banner.items && banner.items.length > 0)
    ? banner.items
    : (operatingList.length > 0 && operatingList[0].banner && operatingList[0].banner.items
      ? operatingList[0].banner.items
      : []);

  if (bannerItems.length > 0) {
    heroContainer.innerHTML = components.heroCarousel(bannerItems);
    initHeroCarousel();
  }

  if (hotMoviesSeries && hotMoviesSeries.movie && hotMoviesSeries.movie.length > 0) {
    sectionsContainer.innerHTML += components.carouselSection('Hot Movies', hotMoviesSeries.movie, { id: 'hot-movies' });
  }
  if (hotMoviesSeries && hotMoviesSeries.series && hotMoviesSeries.series.length > 0) {
    sectionsContainer.innerHTML += components.carouselSection('Hot Series', hotMoviesSeries.series, { id: 'hot-series' });
  }
  if (trending && trending.subjectList && trending.subjectList.length > 0) {
    sectionsContainer.innerHTML += components.carouselSection('Trending Now', trending.subjectList, { id: 'trending' });
  }

  operatingList.forEach((section, index) => {
    if (index === 0 && section.type === 'BANNER') return;
    const items = section.banner && section.banner.items && section.banner.items.length > 0
      ? section.banner.items
      : (section.subjects || []);
    if (items.length > 0) {
      const title = section.title || section.name || 'Featured';
      if (sectionsContainer.querySelector(`[data-section="${title}"]`)) return;
      sectionsContainer.innerHTML += components.carouselSection(title, items, { id: `section-${title.replace(/[\s]+/g, '-').toLowerCase()}` });
    }
  });

  homeList.forEach(section => {
    const items = section.subjects || section.items || section.data || [];
    if (items.length > 0) {
      const title = section.title || section.name || 'Featured';
      if (sectionsContainer.querySelector(`[data-section="${title}"]`)) return;
      sectionsContainer.innerHTML += components.carouselSection(title, items, { id: `section-${title.replace(/\s+/g, '-').toLowerCase()}` });
    }
  });

  topPickList.forEach(section => {
    const items = section.subjects || section.items || section.data || [];
    if (items.length > 0) {
      const title = section.title || section.name || 'Top Picks';
      if (sectionsContainer.querySelector(`[data-section="${title}"]`)) return;
      sectionsContainer.innerHTML += components.carouselSection(title, items, { id: `section-${title.replace(/\s+/g, '-').toLowerCase()}` });
    }
  });

  if (window.HemoraActivity) {
    const continueRow = HemoraActivity.continueSection();
    if (continueRow) sectionsContainer.insertAdjacentHTML('afterbegin', continueRow);
  }

  initCarousels();
  document.querySelectorAll('#sections-container .cs-carousel-section').forEach((section, i) => {
    if (i > 1) return;
    section.querySelectorAll('img[loading="lazy"]').forEach((img, n) => { if (n < 7) img.loading = 'eager'; });
  });
}

function loadLaterSlides() {
  document.querySelectorAll('.cs-hero-backdrop[data-bg]').forEach(el => {
    el.style.backgroundImage = `url('${el.dataset.bg}')`;
    el.removeAttribute('data-bg');
  });
}

function initHeroCarousel() {
  const slides = document.querySelectorAll('.cs-hero-slide');
  (window.requestIdleCallback || (fn => setTimeout(fn, 1500)))(loadLaterSlides, { timeout: 3000 });
  document.addEventListener('visibilitychange', loadLaterSlides, { once: true });
  const dotsContainer = document.getElementById('hero-dots');
  if (slides.length === 0) return;

  let current = 0;
  let interval;

  function showSlide(index) {
    slides.forEach(s => s.classList.remove('active'));
    const dots = document.querySelectorAll('.cs-hero-dot');
    if (dotsContainer) {
      dots.forEach(d => d.classList.remove('active'));
      if (dots[index]) dots[index].classList.add('active');
    }
    if (slides[index]) slides[index].classList.add('active');
    current = index;
  }

  if (dotsContainer) {
    dotsContainer.innerHTML = '';
    slides.forEach((_, i) => {
      const dot = document.createElement('button');
      dot.className = `cs-hero-dot ${i === 0 ? 'active' : ''}`;
      dot.setAttribute('aria-label', `Slide ${i + 1}`);
      dot.addEventListener('click', () => {
        showSlide(i);
        resetAutoPlay();
      });
      dotsContainer.appendChild(dot);
    });
  }

  function nextSlide() {
    const next = (current + 1) % slides.length;
    showSlide(next);
  }

  function autoPlay() {
    interval = setInterval(nextSlide, 5000);
  }

  function resetAutoPlay() {
    clearInterval(interval);
    autoPlay();
  }

  autoPlay();
}

function initCarousels() {
  document.querySelectorAll('.cs-carousel').forEach(carousel => {
    const track = carousel.querySelector('.cs-carousel-track');
    if (!track) return;
    const prevBtn = carousel.parentElement.querySelector('.cs-carousel-prev');
    const nextBtn = carousel.parentElement.querySelector('.cs-carousel-next');

    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        track.scrollBy({ left: -track.clientWidth * 0.7, behavior: 'smooth' });
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        track.scrollBy({ left: track.clientWidth * 0.7, behavior: 'smooth' });
      });
    }

    track.addEventListener('scroll', () => {
      if (prevBtn) prevBtn.style.opacity = track.scrollLeft <= 10 ? '0.5' : '1';
      if (nextBtn) nextBtn.style.opacity = track.scrollLeft + track.clientWidth >= track.scrollWidth - 10 ? '0.5' : '1';
    });

    if (prevBtn) prevBtn.style.opacity = '0.5';
    if (nextBtn) nextBtn.style.opacity = track.scrollLeft + track.clientWidth >= track.scrollWidth - 10 ? '0.5' : '1';
  });
}

document.addEventListener('DOMContentLoaded', initHome);

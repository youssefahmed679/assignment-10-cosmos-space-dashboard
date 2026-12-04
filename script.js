/* ============ COSMOS – Space Explorer Dashboard ============ */

/* ---------- Small helpers ---------- */
const $ = (sel) => document.querySelector(sel);

const store = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
  }
};

function escapeHtml(str = '') {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toast(msg) {
  $('#toastMsg').textContent = msg;
  bootstrap.Toast.getOrCreateInstance($('#appToast'), { delay: 3000 }).show();
}

/* ---------- Navigation ---------- */
function showPage(name) {
  if (!['today', 'launches', 'planets'].includes(name)) name = 'today';
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${name}`));
  document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.page === name));
  closeSidebar();
  window.scrollTo({ top: 0 });
  if (name === 'launches') loadLaunches();
}

window.addEventListener('hashchange', () => showPage(location.hash.slice(1)));

function closeSidebar() {
  $('#sidebar').classList.remove('open');
  $('#sidebarBackdrop').classList.remove('show');
}
$('#menuBtn').addEventListener('click', () => {
  $('#sidebar').classList.add('open');
  $('#sidebarBackdrop').classList.add('show');
});
$('#sidebarBackdrop').addEventListener('click', closeSidebar);

/* =========================================================
   PAGE 1 – Today in Space (NASA APOD)
   ---------------------------------------------------------
   The bug in the original was caused by:
   1) Requesting "today" using the visitor's local date. NASA publishes
      APOD on US Eastern time, so in Egypt (and anywhere ahead of the US)
      "today" often doesn't exist yet → the API returns 400/404.
   2) No handling for days where APOD is a VIDEO (an <img> can't show it).
   3) DEMO_KEY rate-limit (429) errors were not handled.
   4) On error, the side panels stayed stuck on "Loading...".
   All four are fixed below.
   ========================================================= */
const APOD_URL = 'https://api.nasa.gov/planetary/apod';
const MIN_APOD_DATE = '1995-06-16';

const getApiKey = () => store.get('nasaKey', 'DEMO_KEY') || 'DEMO_KEY';

/** Today's date in NASA's time zone (America/New_York) as YYYY-MM-DD */
function nasaToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

function shiftDate(dateStr, days) {
  const d = new Date(dateStr + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function prettyDate(dateStr) {
  return new Date(dateStr + 'T12:00:00Z').toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'
  });
}

function setApodLoading() {
  $('#apodMedia').innerHTML = `<div class="state"><div class="spinner-border text-primary"></div><p>Loading image...</p></div>`;
  ['#apodTitle', '#apodDateText', '#detDate', '#apodSubDate'].forEach((s) => ($(s).textContent = 'Loading...'));
  $('#apodDesc').textContent = 'Loading description...';
  $('#detType').textContent = '–';
  $('#apodCopyright').textContent = '';
  $('#apodHdBtn').classList.add('d-none');
}

function setApodError(title, hint) {
  $('#apodMedia').innerHTML = `
    <div class="state">
      <i class="bi bi-exclamation-triangle-fill"></i>
      <p class="fs-5 text-light">${escapeHtml(title)}</p>
      <p class="small">${hint}</p>
      <button class="btn btn-primary btn-sm mt-2" id="apodRetry"><i class="bi bi-arrow-clockwise me-1"></i> Try again</button>
    </div>`;
  $('#apodRetry').addEventListener('click', () => loadApod($('#apodDate').value || nasaToday()));
  // Don't leave the side panels stuck on "Loading..."
  $('#apodTitle').textContent = 'Unavailable';
  $('#apodDesc').textContent = 'The picture could not be loaded. Try another date or try again in a moment.';
  $('#apodDateText').textContent = $('#detDate').textContent = $('#apodSubDate').textContent = '—';
}

class ApiError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

async function fetchApod(date) {
  const params = new URLSearchParams({ api_key: getApiKey(), date, thumbs: 'true' });
  const res = await fetch(`${APOD_URL}?${params}`);
  if (!res.ok) {
    let msg = res.statusText;
    try { const j = await res.json(); msg = j.msg || j.error?.message || msg; } catch { /* not JSON */ }
    throw new ApiError(res.status, msg);
  }
  return res.json();
}

/** Loads APOD; if a date has no picture yet, walks back up to 3 days. */
async function loadApod(date, tries = 0) {
  if (tries === 0) setApodLoading();
  const today = nasaToday();
  if (date > today) date = today;
  if (date < MIN_APOD_DATE) date = MIN_APOD_DATE;

  try {
    const data = await fetchApod(date);
    renderApod(data);
  } catch (err) {
    if (err.status === 429) {
      setApodError('NASA API rate limit reached',
        'DEMO_KEY allows only a few requests per hour. Add your free key from the ⋮ menu (bottom-left).');
    } else if (err.status === 403) {
      setApodError('Invalid NASA API key', 'Check the key in the ⋮ menu (bottom-left) or reset to DEMO_KEY.');
    } else if ((err.status === 400 || err.status === 404) && tries < 3) {
      // Picture for this date not published yet → use the previous day
      loadApod(shiftDate(date, -1), tries + 1);
    } else if (err.status >= 500 && tries < 2) {
      setTimeout(() => loadApod(date, tries + 1), 1500);
    } else {
      console.error('APOD error:', err);
      setApodError("Failed to load today's image",
        navigator.onLine ? 'NASA servers may be busy. Please try again later.' : 'You appear to be offline.');
    }
  }
}

function youtubeEmbed(url) {
  return url.includes('youtube.com/embed') || url.includes('player.vimeo.com');
}

function renderApod(d) {
  $('#apodDate').value = d.date;
  $('#apodTitle').textContent = d.title;
  $('#apodDesc').textContent = d.explanation;
  $('#apodDateText').textContent = prettyDate(d.date);
  $('#apodSubDate').textContent = prettyDate(d.date);
  $('#detDate').textContent = d.date;
  $('#detType').textContent = d.media_type ? d.media_type[0].toUpperCase() + d.media_type.slice(1) : '—';
  $('#apodCopyright').textContent = d.copyright ? ` · © ${d.copyright.trim()}` : '';

  const box = $('#apodMedia');
  const hdBtn = $('#apodHdBtn');

  if (d.media_type === 'image') {
    const candidates = [d.url, d.hdurl].filter(Boolean);
    hdBtn.href = d.hdurl || d.url;
    hdBtn.classList.remove('d-none');
    box.innerHTML = `<div class="state position-absolute"><div class="spinner-border text-primary"></div></div>`;

    const img = new Image();
    img.alt = d.title;
    let i = 0;
    img.onload = () => { box.innerHTML = ''; box.appendChild(img); requestAnimationFrame(() => img.classList.add('loaded')); };
    img.onerror = () => {
      i += 1;
      if (i < candidates.length) img.src = candidates[i];            // try the HD url as backup
      else setApodError('Image file could not be loaded', 'The picture link from NASA is broken. Try another date.');
    };
    img.addEventListener('click', () => window.open(d.hdurl || d.url, '_blank'));
    img.src = candidates[0];
  } else if (d.media_type === 'video') {
    hdBtn.classList.add('d-none');
    if (youtubeEmbed(d.url)) {
      box.innerHTML = `<iframe src="${escapeHtml(d.url)}" allowfullscreen title="${escapeHtml(d.title)}"></iframe>`;
    } else if (/\.(mp4|webm|ogg)(\?|$)/i.test(d.url)) {
      box.innerHTML = `<video src="${escapeHtml(d.url)}" controls autoplay muted loop playsinline></video>`;
    } else if (d.thumbnail_url) {
      box.innerHTML = `<a href="${escapeHtml(d.url)}" target="_blank" rel="noopener"><img class="loaded" src="${escapeHtml(d.thumbnail_url)}" alt=""></a>`;
    } else {
      box.innerHTML = `<div class="state"><i class="bi bi-play-circle fs-1"></i><a href="${escapeHtml(d.url)}" target="_blank" rel="noopener">Watch today's video</a></div>`;
    }
  } else {
    hdBtn.classList.add('d-none');
    box.innerHTML = `<div class="state"><i class="bi bi-stars fs-1"></i><p>Today's entry is interactive.</p>
      <a href="https://apod.nasa.gov/apod/astropix.html" target="_blank" rel="noopener">Open on NASA's site</a></div>`;
  }
}

function initApod() {
  const today = nasaToday();
  const input = $('#apodDate');
  input.max = today;
  input.value = today;
  $('#apodLoadBtn').addEventListener('click', () => loadApod(input.value || today));
  $('#apodTodayBtn').addEventListener('click', () => loadApod(nasaToday()));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadApod(input.value || today); });
  loadApod(today);
}

/* API-key settings */
$('#settingsModal').addEventListener('show.bs.modal', () => {
  const k = getApiKey();
  $('#apiKeyInput').value = k === 'DEMO_KEY' ? '' : k;
});
$('#apiKeySave').addEventListener('click', () => {
  store.set('nasaKey', $('#apiKeyInput').value.trim() || 'DEMO_KEY');
  bootstrap.Modal.getInstance($('#settingsModal')).hide();
  toast('API key saved');
  loadApod($('#apodDate').value || nasaToday());
});
$('#apiKeyReset').addEventListener('click', () => { $('#apiKeyInput').value = ''; });

/* =========================================================
   PAGE 2 – Launches (The Space Devs – Launch Library 2)
   ========================================================= */
const LAUNCH_URL = 'https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=10&mode=detailed';
const LAUNCH_CACHE_MS = 60 * 60 * 1000; // free tier = 15 req/hour, so cache 1h
let launches = [];
let launchesLoaded = false;
let countdownTimer = null;

async function loadLaunches(force = false) {
  if (launchesLoaded && !force) return;
  const cached = store.get('launchCache');
  if (!force && cached && Date.now() - cached.time < LAUNCH_CACHE_MS) {
    launches = cached.data; launchesLoaded = true; renderLaunches(); return;
  }
  try {
    const res = await fetch(LAUNCH_URL);
    if (!res.ok) throw new Error(res.status);
    const json = await res.json();
    launches = json.results || [];
    store.set('launchCache', { time: Date.now(), data: launches });
    launchesLoaded = true;
    renderLaunches();
  } catch (err) {
    console.error('Launch error:', err);
    if (cached) { launches = cached.data; launchesLoaded = true; renderLaunches(); toast('Showing saved launch data'); return; }
    $('#featuredLaunch').innerHTML = `
      <div class="glass state py-5">
        <i class="bi bi-exclamation-triangle-fill"></i>
        <p class="fs-5 text-light">Failed to load launches</p>
        <p class="small">The free API allows 15 requests per hour. Please try again later.</p>
        <button class="btn btn-primary btn-sm" onclick="loadLaunches(true)">Try again</button>
      </div>`;
  }
}

function launchInfo(l) {
  const net = new Date(l.net);
  return {
    name: l.name,
    provider: l.launch_service_provider?.name || 'Unknown',
    rocket: l.rocket?.configuration?.name || 'Unknown',
    status: l.status?.abbrev || 'TBD',
    date: net.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
    longDate: net.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
    time: net.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC',
    location: l.pad?.location?.name || 'Unknown',
    country: l.pad?.location?.country_code || '',
    image: l.image || '',
    desc: l.mission?.description || 'No mission description available yet.',
    mission: l.mission?.name || '',
    orbit: l.mission?.orbit?.name || '—',
    pad: l.pad?.name || '—',
    netMs: net.getTime(),
    id: l.id
  };
}

const statusClass = (s) => (s === 'Go' ? 'status-go' : 'status-tbd');
const imgOrFallback = (src, cls = '') =>
  src ? `<img src="${escapeHtml(src)}" class="${cls}" alt="" loading="lazy" onerror="this.outerHTML='<div class=\\'img-fallback ${cls}\\'><i class=\\'bi bi-rocket\\'></i></div>'">`
      : `<div class="img-fallback ${cls}"><i class="bi bi-rocket"></i></div>`;

const isFav = (id) => (store.get('favLaunches', [])).includes(id);
function toggleFav(id, btn) {
  let favs = store.get('favLaunches', []);
  favs = favs.includes(id) ? favs.filter((f) => f !== id) : [...favs, id];
  store.set('favLaunches', favs);
  document.querySelectorAll(`[data-fav="${id}"]`).forEach((b) => {
    b.classList.toggle('active', favs.includes(id));
    b.innerHTML = `<i class="bi bi-heart${favs.includes(id) ? '-fill' : ''}"></i>`;
  });
  toast(favs.includes(id) ? 'Added to favorites' : 'Removed from favorites');
}

function renderLaunches() {
  $('#launchCount').textContent = launches.length;
  if (!launches.length) {
    $('#featuredLaunch').innerHTML = `<div class="glass state py-5"><p>No upcoming launches found.</p></div>`;
    return;
  }
  const f = launchInfo(launches[0]);
  $('#featuredLaunch').innerHTML = `
    <div class="glass featured">
      <div class="row g-4">
        <div class="col-lg-6 d-flex flex-column">
          <div class="d-flex align-items-center gap-3 mb-3">
            <span class="badge-soft badge-blue"><i class="bi bi-star-fill me-1"></i> Featured Launch</span>
            <span class="fw-semibold small ${statusClass(f.status)}">${escapeHtml(f.status)}</span>
          </div>
          <h3 class="fw-bold mb-2">${escapeHtml(f.name)}</h3>
          <p class="muted mb-3"><i class="bi bi-building me-1"></i>${escapeHtml(f.provider)}
            <i class="bi bi-rocket-takeoff ms-3 me-1"></i>${escapeHtml(f.rocket)}</p>
          <div class="row g-2 mb-3">
            <div class="col-6"><div class="info-tile"><small><i class="bi bi-calendar me-1"></i>Launch Date</small><b>${f.longDate}</b></div></div>
            <div class="col-6"><div class="info-tile"><small><i class="bi bi-clock me-1"></i>Launch Time</small><b>${f.time}</b></div></div>
            <div class="col-6"><div class="info-tile"><small><i class="bi bi-geo-alt me-1"></i>Location</small><b>${escapeHtml(f.location)}</b></div></div>
            <div class="col-6"><div class="info-tile"><small><i class="bi bi-globe me-1"></i>Country</small><b>${escapeHtml(f.country || '—')}</b></div></div>
          </div>
          <div class="countdown mb-3" id="countdown"></div>
          <p class="featured-desc">${escapeHtml(f.desc)}</p>
          <div class="d-flex gap-2 mt-auto">
            <button class="btn btn-primary flex-grow-1 fw-semibold" onclick="openLaunch(0)"><i class="bi bi-info-circle-fill me-1"></i> View Full Details</button>
            <button class="btn btn-dark-soft fav-btn ${isFav(f.id) ? 'active' : ''}" data-fav="${f.id}" onclick="toggleFav('${f.id}')">
              <i class="bi bi-heart${isFav(f.id) ? '-fill' : ''}"></i></button>
          </div>
        </div>
        <div class="col-lg-6">${imgOrFallback(f.image, 'featured-img')}</div>
      </div>
    </div>`;
  startCountdown(f.netMs);

  $('#launchGrid').innerHTML = launches.slice(1).map((l, idx) => {
    const x = launchInfo(l);
    return `
    <div class="col-md-6 col-xl-4">
      <div class="glass launch-card">
        <div class="launch-img">${imgOrFallback(x.image)}<span class="tag ${statusClass(x.status)}">${escapeHtml(x.status)}</span></div>
        <div class="launch-body">
          <h5>${escapeHtml(x.name)}</h5>
          <p class="muted small mb-2"><i class="bi bi-building me-1"></i>${escapeHtml(x.provider)}</p>
          <ul class="launch-meta">
            <li><i class="bi bi-calendar"></i>${x.date}</li>
            <li><i class="bi bi-clock"></i>${x.time}</li>
            <li><i class="bi bi-rocket-takeoff"></i>${escapeHtml(x.rocket)}</li>
            <li><i class="bi bi-geo-alt"></i><span class="text-truncate">${escapeHtml(x.location)}</span></li>
          </ul>
          <div class="launch-actions">
            <button class="btn btn-dark-soft btn-sm flex-grow-1 fw-semibold" onclick="openLaunch(${idx + 1})">Details</button>
            <button class="btn btn-dark-soft btn-sm fav-btn ${isFav(x.id) ? 'active' : ''}" data-fav="${x.id}" onclick="toggleFav('${x.id}')">
              <i class="bi bi-heart${isFav(x.id) ? '-fill' : ''}"></i></button>
          </div>
        </div>
      </div>
    </div>`;
  }).join('');
}

function startCountdown(target) {
  clearInterval(countdownTimer);
  const el = $('#countdown');
  const tick = () => {
    let diff = Math.max(0, target - Date.now()) / 1000;
    const d = Math.floor(diff / 86400); diff %= 86400;
    const h = Math.floor(diff / 3600); diff %= 3600;
    const m = Math.floor(diff / 60); const s = Math.floor(diff % 60);
    el.innerHTML = [['Days', d], ['Hours', h], ['Min', m], ['Sec', s]]
      .map(([k, v]) => `<div><b>${String(v).padStart(2, '0')}</b><small>${k}</small></div>`).join('');
  };
  tick();
  countdownTimer = setInterval(tick, 1000);
}

function openLaunch(i) {
  const x = launchInfo(launches[i]);
  $('#lmTitle').textContent = x.name;
  $('#lmBody').innerHTML = `
    <div class="mb-3" style="height:260px">${imgOrFallback(x.image, 'featured-img')}</div>
    <div class="row g-2 mb-3">
      ${[['Provider', x.provider], ['Rocket', x.rocket], ['Status', x.status], ['Date', x.longDate],
         ['Time', x.time], ['Pad', x.pad], ['Location', x.location], ['Orbit', x.orbit]]
        .map(([k, v]) => `<div class="col-6 col-md-3"><div class="info-tile"><small>${k}</small><b>${escapeHtml(v)}</b></div></div>`).join('')}
    </div>
    ${x.mission ? `<h6 class="fw-bold">${escapeHtml(x.mission)}</h6>` : ''}
    <p class="featured-desc mb-0">${escapeHtml(x.desc)}</p>`;
  bootstrap.Modal.getOrCreateInstance($('#launchModal')).show();
}

/* =========================================================
   PAGE 3 – Planets (built-in data, no API needed)
   ========================================================= */
const PLANETS = [
  { name: 'Mercury', au: 0.39, a: 57.9, r: 2440, d: 4879, mass: '3.30 × 10^23 kg', me: 0.055, dens: 5.43, period: '88 days', rot: '1407.6 hours', moons: 0, g: 3.7, peri: 46.0, aph: 69.8, ecc: 0.2056, inc: 7.0, tilt: 0.03, temp: 167, esc: 4.3, vol: '6.083 × 10^10 km³', type: 'Terrestrial', by: 'Known since antiquity', when: 'Ancient times',
    color: '#9ca3af', bg: 'radial-gradient(circle at 30% 30%, #f3f4f6, #9ca3af 45%, #4b5563)',
    desc: 'Mercury is the smallest planet and the closest to the Sun. It has almost no atmosphere, so temperatures swing from about 430°C in the day to −180°C at night.' },
  { name: 'Venus', au: 0.72, a: 108.2, r: 6052, d: 12104, mass: '4.87 × 10^24 kg', me: 0.815, dens: 5.24, period: '225 days', rot: '5832.5 hours (retrograde)', moons: 0, g: 8.87, peri: 107.5, aph: 108.9, ecc: 0.0068, inc: 3.39, tilt: 177.4, temp: 464, esc: 10.36, vol: '9.28 × 10^11 km³', type: 'Terrestrial', by: 'Known since antiquity', when: 'Ancient times',
    color: '#f59e0b', bg: 'radial-gradient(circle at 30% 30%, #fde68a, #f59e0b 50%, #92400e)',
    desc: 'Venus is the hottest planet because of its thick carbon-dioxide atmosphere, which traps heat in a runaway greenhouse effect. It spins backwards compared to most planets.' },
  { name: 'Earth', au: 1.0, a: 149.6, r: 6371, d: 12742, mass: '5.97 × 10^24 kg', me: 1.0, dens: 5.51, period: '365.26 days', rot: '23.93 hours', moons: 1, g: 9.81, peri: 147.1, aph: 152.1, ecc: 0.0167, inc: 0.0, tilt: 23.44, temp: 15, esc: 11.19, vol: '1.083 × 10^12 km³', type: 'Terrestrial', by: 'Known since antiquity', when: 'Ancient times',
    color: '#3b82f6', bg: 'radial-gradient(circle at 70% 35%, #22c55e 0 14%, transparent 15%), radial-gradient(circle at 35% 60%, #16a34a 0 18%, transparent 19%), radial-gradient(circle at 30% 30%, #7dd3fc, #2563eb 55%, #1e3a8a)',
    desc: 'Earth is the third planet from the Sun and the only known world to harbor life. About 29% of its surface is land; the remaining 71% is covered with water.' },
  { name: 'Mars', au: 1.52, a: 227.9, r: 3390, d: 6779, mass: '6.42 × 10^23 kg', me: 0.107, dens: 3.93, period: '1.9 years', rot: '24.62 hours', moons: 2, g: 3.71, peri: 206.7, aph: 249.2, ecc: 0.0934, inc: 1.85, tilt: 25.19, temp: -65, esc: 5.03, vol: '1.632 × 10^11 km³', type: 'Terrestrial', by: 'Known since antiquity', when: 'Ancient times',
    color: '#ef4444', bg: 'radial-gradient(circle at 30% 30%, #fdba74, #ef4444 50%, #7f1d1d)',
    desc: 'Mars, the Red Planet, is covered in iron-oxide dust. It hosts Olympus Mons, the tallest volcano in the solar system, and has two small moons: Phobos and Deimos.' },
  { name: 'Jupiter', au: 5.2, a: 778.5, r: 69911, d: 139822, mass: '1.90 × 10^27 kg', me: 317.8, dens: 1.33, period: '11.9 years', rot: '9.93 hours', moons: 97, g: 24.79, peri: 740.6, aph: 816.4, ecc: 0.0489, inc: 1.30, tilt: 3.13, temp: -110, esc: 59.5, vol: '1.431 × 10^15 km³', type: 'Gas Giant', by: 'Known since antiquity', when: 'Ancient times',
    color: '#fdba74', bg: 'repeating-linear-gradient(170deg, #fcd9a5 0 12%, #d97706 12% 18%, #fef3c7 18% 30%, #b45309 30% 36%)',
    desc: 'Jupiter is the largest planet — more than twice as massive as all the others combined. Its Great Red Spot is a storm bigger than Earth that has raged for centuries.' },
  { name: 'Saturn', au: 9.54, a: 1432.0, r: 58232, d: 116464, mass: '5.68 × 10^26 kg', me: 95.16, dens: 0.69, period: '29.5 years', rot: '10.66 hours', moons: 274, g: 10.44, peri: 1352.6, aph: 1514.5, ecc: 0.0565, inc: 2.49, tilt: 26.73, temp: -140, esc: 35.5, vol: '8.271 × 10^14 km³', type: 'Gas Giant', by: 'Known since antiquity', when: 'Ancient times', ring: true,
    color: '#facc15', bg: 'repeating-linear-gradient(175deg, #fde68a 0 14%, #eab308 14% 20%, #fef9c3 20% 32%)',
    desc: 'Saturn is famous for its bright ring system made of ice and rock. It is so light that it would float in a giant bathtub of water, and it has the most known moons.' },
  { name: 'Uranus', au: 19.19, a: 2867.0, r: 25362, d: 50724, mass: '8.68 × 10^25 kg', me: 14.54, dens: 1.27, period: '84.0 years', rot: '17.24 hours (retrograde)', moons: 29, g: 8.69, peri: 2741.3, aph: 3003.6, ecc: 0.0457, inc: 0.77, tilt: 97.77, temp: -195, esc: 21.3, vol: '6.833 × 10^13 km³', type: 'Ice Giant', by: 'William Herschel', when: 'March 13, 1781', ring: true,
    color: '#22d3ee', bg: 'radial-gradient(circle at 30% 30%, #cffafe, #22d3ee 50%, #0e7490)',
    desc: 'Uranus rotates on its side with an axial tilt of about 98°, so each pole gets around 42 years of continuous sunlight followed by 42 years of darkness.' },
  { name: 'Neptune', au: 30.07, a: 4515.0, r: 24622, d: 49244, mass: '1.02 × 10^26 kg', me: 17.15, dens: 1.64, period: '164.8 years', rot: '16.11 hours', moons: 16, g: 11.15, peri: 4444.5, aph: 4545.7, ecc: 0.0113, inc: 1.77, tilt: 28.32, temp: -200, esc: 23.5, vol: '6.254 × 10^13 km³', type: 'Ice Giant', by: 'Le Verrier & Galle', when: 'September 23, 1846',
    color: '#2563eb', bg: 'radial-gradient(circle at 30% 30%, #93c5fd, #2563eb 50%, #1e3a8a)',
    desc: 'Neptune is the farthest planet from the Sun and has the strongest winds in the solar system, reaching over 2,000 km/h. It was the first planet found by mathematics.' }
];

const typeClass = { 'Terrestrial': 'type-terrestrial', 'Gas Giant': 'type-gas', 'Ice Giant': 'type-ice' };
const fmt = (n) => n.toLocaleString('en-US');

function renderPlanetStrip(active) {
  $('#planetStrip').innerHTML = PLANETS.map((p, i) => `
    <button class="planet-chip ${i === active ? 'active' : ''}" onclick="selectPlanet(${i})">
      <div class="planet-ball ${p.ring ? 'ringed' : ''}" style="width:60px;height:60px;background:${p.bg}"></div>
      <b>${p.name}</b><small>${p.au.toFixed(2)} AU</small>
    </button>`).join('');
}

function selectPlanet(i) {
  const p = PLANETS[i];
  store.set('planet', i);
  renderPlanetStrip(i);

  const fav = (store.get('favPlanets', [])).includes(p.name);
  $('#planetMain').innerHTML = `
    <div class="row g-4 align-items-center mb-4">
      <div class="col-md-5 text-center py-3">
        <div class="planet-ball planet-big ${p.ring ? 'ringed' : ''}" style="background:${p.bg}"></div>
      </div>
      <div class="col-md-7">
        <div class="d-flex justify-content-between align-items-start">
          <h3 class="fw-bold display-6 mb-3">${p.name}</h3>
          <button class="btn btn-dark-soft fav-btn ${fav ? 'active' : ''}" id="planetFav"><i class="bi bi-heart${fav ? '-fill' : ''}"></i></button>
        </div>
        <p class="featured-desc mb-0">${p.desc}</p>
      </div>
    </div>
    <div class="row g-3">
      ${[['bi-rulers', 'Semimajor Axis', `${p.a}M km`], ['bi-circle-fill', 'Mean Radius', `${fmt(p.r)} km`],
         ['bi-box', 'Mass', p.mass], ['bi-arrows-collapse', 'Density', `${p.dens} g/cm³`],
         ['bi-arrow-repeat', 'Orbital Period', p.period], ['bi-arrow-clockwise', 'Rotation Period', p.rot],
         ['bi-moon', 'Moons', p.moons], ['bi-arrow-down-up', 'Gravity', `${p.g} m/s²`]]
        .map(([ic, k, v]) => `<div class="col-sm-6"><div class="stat-tile"><small><i class="bi ${ic} me-1"></i>${k}</small><b>${v}</b></div></div>`).join('')}
    </div>`;

  $('#planetFav').addEventListener('click', () => {
    let favs = store.get('favPlanets', []);
    favs = favs.includes(p.name) ? favs.filter((n) => n !== p.name) : [...favs, p.name];
    store.set('favPlanets', favs);
    toast(favs.includes(p.name) ? `${p.name} added to favorites` : `${p.name} removed from favorites`);
    selectPlanet(i);
  });

  const kv = (rows) => rows.map(([k, v]) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`).join('');
  $('#planetSide').innerHTML = `
    <div class="glass p-4">
      <h4 class="card-head"><i class="bi bi-person-badge text-purple"></i> Discovery Info</h4>
      ${kv([['Discovered By', p.by], ['Discovery Date', p.when], ['Body Type', 'Planet'], ['Volume', p.vol]])}
    </div>
    <div class="glass p-4">
      <h4 class="card-head"><i class="bi bi-lightbulb-fill text-warning"></i> Quick Facts</h4>
      <ul class="facts p-0 m-0">
        <li><i class="bi bi-check2"></i>Mass: ${p.mass}</li>
        <li><i class="bi bi-check2"></i>Surface gravity: ${p.g} m/s²</li>
        <li><i class="bi bi-check2"></i>A day lasts ${p.rot}</li>
        <li><i class="bi bi-check2"></i>Axial tilt: ${p.tilt}°</li>
      </ul>
    </div>
    <div class="glass p-4">
      <h4 class="card-head"><i class="bi bi-stars text-primary"></i> Orbital Characteristics</h4>
      ${kv([['Perihelion', `${p.peri}M km`], ['Aphelion', `${p.aph}M km`], ['Eccentricity', p.ecc.toFixed(4)],
            ['Inclination', `${p.inc}°`], ['Axial Tilt', `${p.tilt}°`], ['Avg Temperature', `${p.temp}°C`],
            ['Escape Velocity', `${p.esc} km/s`]])}
    </div>
    <a class="btn btn-primary btn-lg fw-semibold" target="_blank" rel="noopener"
       href="https://science.nasa.gov/${p.name.toLowerCase()}/"><i class="bi bi-book-fill me-2"></i>Learn More</a>`;
}

function renderComparison() {
  $('#cmpBody').innerHTML = PLANETS.map((p, i) => `
    <tr onclick="selectPlanet(${i}); window.scrollTo({top:0, behavior:'smooth'})">
      <td><span class="cmp-dot" style="background:${p.color}"></span><b>${p.name}</b></td>
      <td>${p.au.toFixed(2)}</td>
      <td>${fmt(p.d)}</td>
      <td>${p.me.toFixed(3)}</td>
      <td>${p.period}</td>
      <td>${p.moons}</td>
      <td><span class="type-badge ${typeClass[p.type]}">${p.type}</span></td>
    </tr>`).join('');
}

/* ---------- Start ---------- */
document.addEventListener('DOMContentLoaded', () => {
  $('#planetCount').textContent = PLANETS.length;
  initApod();
  selectPlanet(store.get('planet', 2));
  renderComparison();
  showPage(location.hash.slice(1) || 'today');
  // Pre-fetch launch count for the top bar
  loadLaunches();
});

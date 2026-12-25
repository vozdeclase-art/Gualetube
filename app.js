'use strict';

const LS_KEY = 'gualetube.v1';
const ALLORIGINS_PROXY = 'https://api.allorigins.win/raw?url=';
const INVIDIOUS_INSTANCES = [
  'https://invidious.materialio.us',
  'https://invidious.nerdvpn.de',
  'https://invidious.f5.si',
  'https://inv.nadeko.net'
];
const ICON_PLAY = '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
const ICON_PAUSE = '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';

let state = loadState();
let player = null;
let playerReady = false;
let pendingPlay = null;
let ytApiPromise = null;
let playContext = { queue: [], index: 0, playlistId: null };
let currentVideoId = null;
let wasPlayingBeforeHide = false;
let playerEnded = false;
let isPlaying = false;
let toastTimer = null;
let searchTimer = null;
let searchToken = 0;
let dragState = null;
let suppressRowClick = false;
let pendingPlaylistAdd = false;

function defaultState() {
  return {
    version: 1,
    videos: [],
    playlists: [],
    activePlaylistId: null,
    current: null,
    settings: {
      background: true,
      autoplayNext: true,
      loop: false,
      shuffle: false
    }
  };
}

function parseVideoId(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (!value) return null;
  const patterns = [
    /(?:youtu\.be\/|v=|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/i,
    /^([A-Za-z0-9_-]{11})$/
  ];
  for (const pattern of patterns) {
    const match = value.match(pattern);
    if (match) return match[1];
  }
  return null;
}

function defaultThumb(id) {
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}

function safeThumb(url, id) {
  if (typeof url !== 'string' || !url.trim()) return defaultThumb(id);
  try {
    const parsed = new URL(url, location.href);
    if (parsed.protocol === 'https:') return parsed.href;
  } catch (error) {
    // Ignorar URLs inválidas y usar la miniatura por defecto.
  }
  return defaultThumb(id);
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function fmtDate(timestamp) {
  try {
    return new Date(timestamp).toLocaleDateString('es-AR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  } catch (error) {
    return '';
  }
}

function normalizeState(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') return base;

  const next = {
    ...base,
    ...raw,
    settings: { ...base.settings, ...(raw.settings || {}) }
  };

  next.videos = Array.isArray(raw.videos)
    ? raw.videos
        .filter((video) => video && parseVideoId(video.id))
        .map((video) => {
          const id = parseVideoId(video.id);
          return {
            id,
            title: String(video.title || `Video ${id}`).slice(0, 300),
            uploader: String(video.uploader || 'YouTube').slice(0, 200),
            thumbnail: safeThumb(video.thumbnail, id),
            duration: Number(video.duration) || 0,
            addedAt: Number(video.addedAt) || Date.now()
          };
        })
    : [];

  next.playlists = Array.isArray(raw.playlists)
    ? raw.playlists
        .filter((playlist) => playlist && playlist.id)
        .map((playlist) => ({
          id: String(playlist.id),
          name: String(playlist.name || 'Playlist').slice(0, 120),
          createdAt: Number(playlist.createdAt) || Date.now(),
          videoIds: Array.isArray(playlist.videoIds)
            ? playlist.videoIds.map(parseVideoId).filter(Boolean)
            : []
        }))
    : [];

  if (!next.playlists.some((playlist) => playlist.id === next.activePlaylistId)) {
    next.activePlaylistId = null;
  }

  if (raw.current && parseVideoId(raw.current.videoId)) {
    next.current = {
      videoId: parseVideoId(raw.current.videoId),
      playlistId: parseVideoId(raw.current.playlistId) || null,
      index: Number(raw.current.index) || 0
    };
  } else {
    next.current = null;
  }

  return next;
}

function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return defaultState();
    return normalizeState(JSON.parse(raw));
  } catch (error) {
    console.warn('No pude leer localStorage:', error);
    return defaultState();
  }
}

function saveState() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  } catch (error) {
    console.warn('No pude guardar en localStorage:', error);
    toast('No pude guardar: memoria llena o modo privado.');
  }
}

function toast(message) {
  const element = document.getElementById('toast');
  if (!element) return;
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('show'), 3200);
}

function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.remove('hidden');
  if (id === 'addModal') {
    setTimeout(() => document.getElementById('videoUrl').focus(), 30);
  }
  if (id === 'playlistModal') {
    setTimeout(() => document.getElementById('playlistName').focus(), 30);
  }
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.classList.add('hidden');
}

function makeCard(video) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'card';
  card.dataset.id = video.id;
  card.innerHTML = `
    <div class="thumb">
      <img src="${safeThumb(video.thumbnail, video.id)}" alt="" loading="lazy" referrerpolicy="no-referrer" />
      <span class="card-play" aria-hidden="true">▶</span>
    </div>
    <div class="card-body">
      <div class="card-title"></div>
      <div class="card-meta"></div>
    </div>
  `;
  card.querySelector('.card-title').textContent = video.title;
  card.querySelector('.card-meta').textContent = video.uploader;
  card.addEventListener('click', () => openVideo(video.id));
  return card;
}

function renderHome() {
  const grid = document.getElementById('videoGrid');
  if (!grid) return;
  const videos = state.videos.slice();
  grid.replaceChildren(...videos.map(makeCard));

  const empty = document.getElementById('emptyState');
  const count = document.getElementById('libraryCount');
  if (count) {
    count.textContent = `${state.videos.length} ${state.videos.length === 1 ? 'video' : 'videos'}`;
  }

  if (!empty) return;
  if (state.videos.length === 0) {
    empty.classList.remove('hidden');
    const strong = empty.querySelector('strong');
    const copy = empty.querySelector('p');
    strong.textContent = 'Tu biblioteca está vacía';
    copy.textContent = 'Buscá videos de YouTube o agregá el primero por enlace.';
  } else {
    empty.classList.add('hidden');
  }
}

function renderLibrary() {
  const grid = document.getElementById('libraryGrid');
  if (!grid) return;
  grid.replaceChildren(...state.videos.map(makeCard));
}

function renderPlaylistList() {
  const box = document.getElementById('playlistList');
  if (!box) return;
  box.replaceChildren();

  if (state.playlists.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'side-empty';
    empty.textContent = 'Todavía no hay playlists.';
    box.appendChild(empty);
    return;
  }

  for (const playlist of state.playlists) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'playlist-item' + (playlist.id === state.activePlaylistId ? ' is-active' : '');
    button.innerHTML = `
      <span class="pi-icon" aria-hidden="true">▤</span>
      <span class="pi-text">
        <span class="pi-name"></span>
        <span class="pi-count"></span>
      </span>
    `;
    button.querySelector('.pi-name').textContent = playlist.name;
    button.querySelector('.pi-count').textContent = `${playlist.videoIds.length} videos`;
    button.addEventListener('click', () => openPlaylist(playlist.id));
    box.appendChild(button);
  }
}

function renderPlaylistSelect() {
  const select = document.getElementById('playlistSelect');
  if (!select) return;
  const previous = select.value;
  select.replaceChildren(new Option('Sin playlist', ''));
  for (const playlist of state.playlists) {
    select.add(new Option(playlist.name, playlist.id));
  }
  select.value = previous && [...select.options].some((option) => option.value === previous)
    ? previous
    : '';
}

function renderSidePlaylists() {
  const box = document.getElementById('sidePlaylists');
  if (!box) return;
  box.replaceChildren();

  if (state.playlists.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'side-empty';
    empty.textContent = 'Todavía no hay playlists.';
    box.appendChild(empty);
    return;
  }

  for (const playlist of state.playlists) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'playlist-item';
    button.innerHTML = `
      <span class="pi-icon" aria-hidden="true">▤</span>
      <span class="pi-text">
        <span class="pi-name"></span>
        <span class="pi-count"></span>
      </span>
    `;
    button.querySelector('.pi-name').textContent = playlist.name;
    button.querySelector('.pi-count').textContent = `${playlist.videoIds.length}`;
    button.addEventListener('click', () => openPlaylist(playlist.id));
    box.appendChild(button);
  }
}

function renderPlaylistView() {
  const playlist = state.playlists.find((item) => item.id === state.activePlaylistId);
  if (!playlist) return;

  const videos = playlist.videoIds
    .map((id) => state.videos.find((video) => video.id === id))
    .filter(Boolean);

  document.getElementById('plTitle').textContent = playlist.name;
  document.getElementById('plMeta').textContent =
    `${videos.length} ${videos.length === 1 ? 'video' : 'videos'} · ${fmtDate(playlist.createdAt)}`;
  document.getElementById('plPlayBtn').disabled = videos.length === 0;

  const box = document.getElementById('plItems');
  box.replaceChildren();

  if (videos.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'side-empty';
    empty.textContent = 'Esta playlist está vacía. Agregá videos desde la biblioteca.';
    box.appendChild(empty);
    return;
  }

  videos.forEach((video, index) => {
    const row = document.createElement('div');
    row.className = 'pl-item';

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'pl-open';
    open.innerHTML = `
      <span class="pl-index">${index + 1}</span>
      <img class="pl-thumb" src="${safeThumb(video.thumbnail, video.id)}" alt="" loading="lazy" />
      <span class="pl-body">
        <span class="pl-title"></span>
        <span class="pl-meta"></span>
      </span>
    `;
    open.querySelector('.pl-title').textContent = video.title;
    open.querySelector('.pl-meta').textContent = `${video.uploader} · ${fmtDate(video.addedAt)}`;
    open.addEventListener('click', () => startPlaylist(playlist.id, index));

    const tools = document.createElement('div');
    tools.className = 'pl-tools';

    const up = document.createElement('button');
    up.type = 'button';
    up.className = 'icon-btn';
    up.textContent = '↑';
    up.setAttribute('aria-label', 'Subir video');
    up.disabled = index === 0;
    up.addEventListener('click', () => movePlaylist(playlist.id, index, -1));

    const down = document.createElement('button');
    down.type = 'button';
    down.className = 'icon-btn';
    down.textContent = '↓';
    down.setAttribute('aria-label', 'Bajar video');
    down.disabled = index === videos.length - 1;
    down.addEventListener('click', () => movePlaylist(playlist.id, index, 1));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn';
    remove.textContent = '×';
    remove.setAttribute('aria-label', 'Quitar de la playlist');
    remove.addEventListener('click', () => removeFromPlaylist(playlist.id, index));

    tools.append(up, down, remove);
    row.append(open, tools);
    box.appendChild(row);
  });
}

function renderSaveModal() {
  const box = document.getElementById('savePlaylists');
  if (!box) return;
  box.replaceChildren();

  const video = state.videos.find((item) => item.id === currentVideoId);
  if (!video) {
    const empty = document.createElement('p');
    empty.className = 'side-empty';
    empty.textContent = 'No hay un video activo.';
    box.appendChild(empty);
    return;
  }

  if (state.playlists.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'side-empty';
    empty.textContent = 'Todavía no hay playlists. Creá una primero.';
    box.appendChild(empty);
    return;
  }

  for (const playlist of state.playlists) {
    const active = playlist.videoIds.includes(video.id);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'save-item' + (active ? ' is-on' : '');
    button.innerHTML = `
      <span class="pi-icon" aria-hidden="true">▤</span>
      <span class="pi-text">
        <span class="pi-name"></span>
        <span class="pi-count"></span>
      </span>
      <span class="check" aria-hidden="true">✓</span>
    `;
    button.querySelector('.pi-name').textContent = playlist.name;
    button.querySelector('.pi-count').textContent = `${playlist.videoIds.length} videos`;
    button.addEventListener('click', () => addCurrentToPlaylist(playlist.id));
    box.appendChild(button);
  }
}

function render() {
  renderPlaylistList();
  renderPlaylistSelect();
  renderHome();
  renderLibrary();
  if (!document.getElementById('view-playlist').classList.contains('hidden')) {
    renderPlaylistView();
  }
  renderSidePlaylists();
  renderSaveModal();

  const loopBtn = document.getElementById('loopBtn');
  if (loopBtn) {
    loopBtn.classList.toggle('is-active', state.settings.loop);
    loopBtn.setAttribute('aria-pressed', String(state.settings.loop));
  }
  const shuffleBtn = document.getElementById('shuffleBtn');
  if (shuffleBtn) {
    shuffleBtn.classList.toggle('is-active', state.settings.shuffle);
    shuffleBtn.setAttribute('aria-pressed', String(state.settings.shuffle));
  }
}

function updateBgStatus(message) {
  const status = document.getElementById('bgStatus');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('warn', /error|no pudo|revis/i.test(message));
}

function setupMediaSession(video) {
  if (!('mediaSession' in navigator) || typeof window.MediaMetadata !== 'function') return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: video.title,
      artist: video.uploader,
      album: 'Gualetube',
      artwork: [
        {
          src: safeThumb(video.thumbnail, video.id),
          sizes: '480x360',
          type: 'image/jpeg'
        }
      ]
    });

    const handlers = {
      play: () => {
        if (playerReady && player) player.playVideo();
      },
      pause: () => {
        if (playerReady && player) player.pauseVideo();
      },
      nexttrack: () => playNext(),
      previoustrack: () => playPrev(),
      seekbackward: (details) => {
        if (playerReady && player && typeof player.seekByTime === 'function') {
          player.seekByTime(-(details.seekOffset || 10));
        }
      },
      seekforward: (details) => {
        if (playerReady && player && typeof player.seekByTime === 'function') {
          player.seekByTime(details.seekOffset || 10);
        }
      },
      seekto: (details) => {
        if (playerReady && player && Number.isFinite(details.seekTime)) {
          player.seekTo(details.seekTime, false);
        }
      }
    };

    for (const [action, handler] of Object.entries(handlers)) {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch (error) {
        // La acción no está soportada en este navegador; no es crítico.
      }
    }

    navigator.mediaSession.playbackState = 'playing';
  } catch (error) {
    // Media Session es una mejora opcional.
  }
}

function setMediaPlaying(playing) {
  try {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    }
  } catch (error) {
    // Ignorar.
  }
}

function updatePlayButton(playing) {
  const button = document.getElementById('playPauseBtn');
  if (!button) return;
  button.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
  button.setAttribute('aria-label', playing ? 'Pausar' : 'Reproducir');
}

function showPlayer() {
  const host = document.getElementById('player');
  const fallback = document.getElementById('miniFallback');
  if (host) host.classList.remove('hidden');
  if (fallback) fallback.classList.add('hidden');
}

function onPlayerError(event) {
  const code = event.data;
  const messages = {
    2: 'ID de video inválido.',
    5: 'Error del reproductor de YouTube.',
    101: 'Este video no permite reproducción incrustada.',
    150: 'Este video no permite reproducción incrustada.'
  };
  const message = messages[code] || 'No se pudo cargar este video.';
  const fallback = document.getElementById('miniFallback');
  if (fallback) {
    fallback.textContent = message;
    fallback.classList.remove('hidden');
  }
  const host = document.getElementById('player');
  if (host) host.classList.add('hidden');
  updatePlayButton(false);
  setMediaPlaying(false);
  isPlaying = false;
  renderQueueUI();
  toast(message);
}

function onPlayerReady() {
  playerReady = true;
  showPlayer();
  updatePlayButton(false);

  if (pendingPlay) {
    const { videoId, autoplay } = pendingPlay;
    pendingPlay = null;
    if (videoId !== currentVideoId) {
      player.loadVideoById(videoId);
      if (autoplay) player.playVideo();
    } else if (autoplay) {
      player.playVideo();
    }
  }

  const video = state.videos.find((item) => item.id === currentVideoId);
  if (video) setupMediaSession(video);
}

function onPlayerStateChange(event) {
  const value = event.data;
  if (value === YT.PlayerState.PLAYING) {
    isPlaying = true;
    updatePlayButton(true);
    setMediaPlaying(true);
    renderQueueUI();
  } else if (value === YT.PlayerState.PAUSED) {
    isPlaying = false;
    updatePlayButton(false);
    setMediaPlaying(false);
    renderQueueUI();
  } else if (value === YT.PlayerState.ENDED) {
    isPlaying = false;
    handleEnded();
  }
}

function loadYouTubeAPI() {
  if (window.YT && window.YT.Player) {
    initPlayer();
    return;
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    window.onYouTubeIframeAPIReady = () => {
      initPlayer();
      resolve();
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      const fallback = document.getElementById('miniFallback');
      if (fallback) {
        fallback.textContent = 'No pude cargar el reproductor de YouTube. Revisá la conexión.';
        fallback.classList.remove('hidden');
      }
      resolve();
    };
    document.head.appendChild(script);
  });

  return ytApiPromise;
}

function initPlayer() {
  if (player) return;
  const host = document.getElementById('player');
  if (!host) return;
  const videoId = (pendingPlay && pendingPlay.videoId) || currentVideoId;
  if (!videoId) return;

  try {
    player = new YT.Player('player', {
      width: '100%',
      height: '100%',
      videoId,
      playerVars: {
        playsinline: 1,
        rel: 0,
        modestbranding: 1,
        autoplay: 0
      },
      events: {
        onReady: onPlayerReady,
        onStateChange: onPlayerStateChange,
        onError: onPlayerError
      }
    });
  } catch (error) {
    console.error('No pude crear el reproductor:', error);
  }
}

function updateWatch(video) {
  currentVideoId = video.id;
  document.getElementById('watchTitle').textContent = video.title;
  document.getElementById('watchChannel').textContent = video.uploader;

  let count = 'Biblioteca';
  if (state.current && state.current.videoId === video.id) {
    if (state.current.playlistId) {
      const playlist = state.playlists.find((item) => item.id === state.current.playlistId);
      if (playlist) {
        const index = playlist.videoIds.indexOf(video.id);
        if (index >= 0) count = `Playlist · ${index + 1} de ${playlist.videoIds.length}`;
      }
    }
  }
  document.getElementById('watchCount').textContent = count;
  document.getElementById('openYtBtn').href = `https://www.youtube.com/watch?v=${video.id}`;
  document.getElementById('watchDesc').textContent =
    `${video.uploader} · agregado el ${fmtDate(video.addedAt)}.`;

  const now = document.getElementById('nowPlaying');
  now.replaceChildren();
  const image = document.createElement('img');
  image.src = safeThumb(video.thumbnail, video.id);
  image.alt = '';
  const info = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = video.title;
  const channel = document.createElement('span');
  channel.textContent = video.uploader;
  info.append(title, channel);
  now.append(image, info);

  renderUpNext();
}

function renderUpNext() {
  const box = document.getElementById('upNextList');
  if (!box) return;
  box.replaceChildren();

  if (playContext.queue.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'side-empty';
    empty.textContent = 'Sin lista.';
    box.appendChild(empty);
    return;
  }

  const remaining = Math.max(0, playContext.queue.length - playContext.index - 1);
  const next = playContext.queue.slice(playContext.index + 1, playContext.index + 9);

  if (next.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'side-empty';
    empty.textContent = 'Fin de la lista.';
    box.appendChild(empty);
  } else {
    next.forEach((id, offset) => {
      const video = state.videos.find((item) => item.id === id);
      if (!video) return;
      const index = playContext.index + 1 + offset;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'small-item';
      button.innerHTML = `
        <img class="small-thumb" src="${safeThumb(video.thumbnail, video.id)}" alt="" loading="lazy" />
        <span class="small-title"></span>
      `;
      button.querySelector('.small-title').textContent = video.title;
      button.addEventListener('click', () => playQueueItem(index));
      box.appendChild(button);
    });
  }

  document.getElementById('upNextCount').textContent =
    `${remaining} ${remaining === 1 ? 'restante' : 'restantes'}`;
}

function loadVideo(id, { autoplay = true } = {}) {
  const video = state.videos.find((item) => item.id === id);
  if (!video) return;

  currentVideoId = id;
  playerEnded = false;
  updateWatch(video);

  if (playerReady && player) {
    showPlayer();
    player.loadVideoById(id);
    if (autoplay) {
      try {
        player.playVideo();
      } catch (error) {
        // El reproductor puede rechazar el autoplay; el usuario puede tocar play.
      }
    }
  } else {
    pendingPlay = { videoId: id, autoplay };
    showPlayer();
    loadYouTubeAPI();
  }
}

function playQueueItem(index, { autoplay = true } = {}) {
  const id = playContext.queue[index];
  if (!id) return;
  playContext.index = index;
  state.current = {
    videoId: id,
    playlistId: playContext.playlistId,
    index
  };
  currentVideoId = id;
  saveState();
  renderQueueUI();
  loadVideo(id, { autoplay });
}

function startPlaylist(playlistId, index = 0) {
  const playlist = state.playlists.find((item) => item.id === playlistId);
  if (!playlist) return;

  const queue = playlist.videoIds.filter((id) => state.videos.some((video) => video.id === id));
  if (queue.length === 0) {
    toast('La playlist no tiene videos.');
    return;
  }

  const safeIndex = Math.min(Math.max(index, 0), queue.length - 1);
  playContext = { queue, index: safeIndex, playlistId: playlist.id };
  state.current = {
    videoId: queue[safeIndex],
    playlistId: playlist.id,
    index: safeIndex
  };
  currentVideoId = queue[safeIndex];
  saveState();
  switchView('watch');
  loadVideo(queue[safeIndex], { autoplay: true });
}

function openVideo(id, options = {}) {
  const video = state.videos.find((item) => item.id === id);
  if (!video) return;

  let queue;
  let index;

  if (options.playlistId) {
    const playlist = state.playlists.find((item) => item.id === options.playlistId);
    queue = playlist
      ? playlist.videoIds.filter((idItem) => state.videos.some((itemVideo) => itemVideo.id === idItem))
      : [];
    index = queue.indexOf(id);
    if (index < 0) index = 0;
    playContext = { queue, index, playlistId: playlist ? playlist.id : null };
  } else {
    queue = state.videos.map((item) => item.id);
    index = queue.indexOf(id);
    if (index < 0) index = 0;
    playContext = { queue, index, playlistId: null };
  }

  state.current = {
    videoId: id,
    playlistId: playContext.playlistId,
    index
  };
  currentVideoId = id;
  saveState();
  switchView('watch');
  loadVideo(id, { autoplay: true });
}

function playNext() {
  if (playContext.queue.length === 0) return;

  if (playContext.index >= playContext.queue.length - 1) {
    if (state.settings.loop) {
      playQueueItem(0);
    } else {
      toast('No hay más videos en la lista.');
    }
    return;
  }

  let next = playContext.index + 1;
  if (state.settings.shuffle && playContext.queue.length > 1) {
    let candidate;
    do {
      candidate = Math.floor(Math.random() * playContext.queue.length);
    } while (candidate === playContext.index);
    next = candidate;
  }
  playQueueItem(next);
}

function playPrev() {
  if (playContext.queue.length === 0) return;
  playQueueItem(Math.max(0, playContext.index - 1));
}

function togglePlay() {
  if (!playerReady || !player) return;
  const value = player.getPlayerState();
  if (value === YT.PlayerState.PLAYING) {
    player.pauseVideo();
    isPlaying = false;
    renderQueueUI();
  } else {
    player.playVideo();
    isPlaying = true;
    renderQueueUI();
  }
}

function handleEnded() {
  if (playContext.queue.length === 0) return;

  if (playContext.index < playContext.queue.length - 1) {
    let next = playContext.index + 1;
    if (state.settings.shuffle && playContext.queue.length > 1) {
      let candidate;
      do {
        candidate = Math.floor(Math.random() * playContext.queue.length);
      } while (candidate === playContext.index);
      next = candidate;
    }
    playQueueItem(next);
  } else if (state.settings.loop) {
    playQueueItem(0);
  } else {
    playerEnded = true;
    updatePlayButton(false);
    setMediaPlaying(false);
    renderQueueUI();
    toast('Fin de la cola.');
  }
}

function toggleLoop() {
  state.settings.loop = !state.settings.loop;
  saveState();
  render();
  toast(state.settings.loop ? 'Repetición activada.' : 'Repetición desactivada.');
}

function toggleShuffle() {
  state.settings.shuffle = !state.settings.shuffle;
  saveState();
  render();
  toast(state.settings.shuffle ? 'Aleatorio activado.' : 'Aleatorio desactivado.');
}

function handleVisibility() {
  if (document.hidden) {
    if (playerReady && player) {
      wasPlayingBeforeHide = player.getPlayerState() === YT.PlayerState.PLAYING;
      updateBgStatus(
        state.settings.background
          ? 'Pestaña oculta: no pauso la reproducción; el navegador decide.'
          : 'Pestaña oculta: reanudación al volver desactivada.'
      );
    } else {
      updateBgStatus('Cargando reproductor...');
    }
  } else {
    if (
      wasPlayingBeforeHide &&
      playerReady &&
      player &&
      player.getPlayerState() === YT.PlayerState.PAUSED
    ) {
      try {
        player.playVideo();
      } catch (error) {
        // Ignorar.
      }
      toast('Continué la reproducción al volver.');
    }
    wasPlayingBeforeHide = false;
    if (state.settings.background) {
      updateBgStatus('Activo: reanudo la reproducción al volver.');
    }
  }
}

function openPlaylist(playlistId) {
  if (!state.playlists.some((playlist) => playlist.id === playlistId)) return;
  state.activePlaylistId = playlistId;
  saveState();
  switchView('playlist');
}

function openAddModal() {
  const modal = document.getElementById('addModal');
  if (!modal) return;
  modal.classList.remove('hidden');
  const status = document.getElementById('addStatus');
  status.textContent = '';
  status.className = 'status';
  document.getElementById('videoUrl').value = '';
  renderPlaylistSelect();
  document.getElementById('playlistSelect').value = '';
  setTimeout(() => document.getElementById('videoUrl').focus(), 30);
}

function openSaveModal() {
  if (!currentVideoId) return;
  renderSaveModal();
  openModal('saveModal');
}

function openPlaylistModal(addCurrent = false) {
  pendingPlaylistAdd = Boolean(addCurrent);
  document.getElementById('plModalTitle').textContent = 'Nueva playlist';
  document.getElementById('confirmPlaylist').textContent = 'Crear';
  document.getElementById('playlistName').value = '';
  const status = document.getElementById('playlistStatus');
  status.textContent = '';
  status.className = 'status';
  openModal('playlistModal');
}

async function handleAdd() {
  const input = document.getElementById('videoUrl').value.trim();
  const status = document.getElementById('addStatus');
  if (!input) {
    status.textContent = 'Pegá un enlace o un ID primero.';
    status.className = 'status error';
    return;
  }

  const playlistId = document.getElementById('playlistSelect').value;
  status.className = 'status';
  status.textContent = 'Buscando el video...';

  try {
    await addVideo(input, playlistId);
    status.className = 'status ok';
    status.textContent = playlistId ? 'Agregado a la playlist y a tu biblioteca.' : 'Agregado a tu biblioteca.';
    setTimeout(() => {
      closeModal('addModal');
      document.getElementById('videoUrl').value = '';
    }, 700);
  } catch (error) {
    status.className = 'status error';
    status.textContent = error.message || 'No pude agregar el video.';
  }
}

async function addVideo(raw, playlistId = '') {
  const id = parseVideoId(raw);
  if (!id) {
    throw new Error('No reconocí ese enlace. Usá un enlace de YouTube o el ID de 11 caracteres.');
  }

  const existing = state.videos.find((video) => video.id === id);
  const meta = existing ? null : await fetchVideoMeta(id);

  if (!existing) {
    state.videos.push({
      id,
      title: meta.title || `Video ${id}`,
      uploader: meta.uploader || 'YouTube',
      thumbnail: meta.thumbnail || defaultThumb(id),
      duration: 0,
      addedAt: Date.now()
    });
  }

  if (playlistId) {
    const playlist = state.playlists.find((item) => item.id === playlistId);
    if (playlist && !playlist.videoIds.includes(id)) {
      playlist.videoIds.push(id);
    }
  }

  saveState();
  render();
  return state.videos.find((video) => video.id === id);
}

async function fetchVideoMeta(id) {
  const target = `https://www.youtube.com/watch?v=${id}`;
  const url = `https://noembed.com/embed?url=${encodeURIComponent(target)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) throw new Error('No se pudo obtener la metadata');
    const data = await response.json();
    if (data && data.title) {
      return {
        title: data.title,
        uploader: data.author_name || 'YouTube',
        thumbnail: safeThumb(data.thumbnail_url || '', id)
      };
    }
    throw new Error('Sin metadata');
  } catch (error) {
    return {
      title: `Video ${id}`,
      uploader: 'YouTube',
      thumbnail: defaultThumb(id)
    };
  } finally {
    clearTimeout(timer);
  }
}

function fmtDuration(totalSeconds) {
  const seconds = Number(totalSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

function normalizeInvidiousResult(item) {
  const id = item.videoId;
  return {
    id,
    title: item.title || `Video ${id}`,
    uploader: item.author || 'YouTube',
    thumbnail: safeThumb(item.thumbnail || '', id),
    duration: Number(item.lengthSeconds || item.length || 0)
  };
}

async function fetchInvidiousJson(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || 20000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const text = (await response.text()).trim();
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed;
      if (parsed.items || parsed.results) return parsed.items || parsed.results;
      if (parsed.data && typeof parsed.data.content === 'string') {
        const content = parsed.data.content.trim();
        if (content.startsWith('[')) return JSON.parse(content);
        if (content.startsWith('{')) return JSON.parse(content);
      }
      if (parsed.data && Array.isArray(parsed.data.items)) return parsed.data.items;
    } catch (error) {
      // Puede ser Markdown con JSON incrustado; se intenta abajo.
    }

    const start = text.indexOf('[');
    const end = text.lastIndexOf(']');
    if (start !== -1 && end > start) return JSON.parse(text.slice(start, end + 1));

    throw new Error('No se encontró el JSON de búsqueda');
  } finally {
    clearTimeout(timer);
  }
}

async function fetchInvidiousPage(instance, query, page) {
  const endpoint = `${instance}/api/v1/search?q=${encodeURIComponent(query)}&page=${page}`;
  const candidates = [
    { url: `https://r.jina.ai/${endpoint}`, timeout: 25000 },
    { url: `${ALLORIGINS_PROXY}${encodeURIComponent(endpoint)}`, timeout: 15000 },
    { url: endpoint, timeout: 12000 }
  ];

  let lastError = null;
  for (const candidate of candidates) {
    try {
      const data = await fetchInvidiousJson(candidate.url, candidate.timeout);
      const raw = Array.isArray(data) ? data : data.items || data.results || [];
      const seen = new Set();
      const videos = [];

      for (const item of raw) {
        if (!item || item.type !== 'video' || !item.videoId || seen.has(item.videoId)) {
          continue;
        }
        seen.add(item.videoId);
        videos.push(normalizeInvidiousResult(item));
        if (videos.length === 20) break;
      }
      return videos;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error('No se pudo buscar');
}

async function searchYouTubePage(query, page) {
  const errors = [];

  for (const instance of INVIDIOUS_INSTANCES) {
    try {
      const videos = await fetchInvidiousPage(instance, query, page);
      if (videos.length) return videos;
    } catch (error) {
      errors.push(error.message);
    }
  }

  throw new Error(errors[0] || 'No se pudo buscar');
}

function mergeSearchResults(firstPage, secondPage) {
  const seen = new Set();
  const videos = [];
  for (const video of [...firstPage, ...secondPage]) {
    if (seen.has(video.id)) continue;
    seen.add(video.id);
    videos.push(video);
    if (videos.length === 20) break;
  }
  return videos;
}

async function searchYouTube(query) {
  const errors = [];

  for (const instance of INVIDIOUS_INSTANCES) {
    try {
      const [firstPage, secondPage] = await Promise.all([
        fetchInvidiousPage(instance, query, 1),
        fetchInvidiousPage(instance, query, 2).catch(() => [])
      ]);

      const videos = mergeSearchResults(firstPage, secondPage);
      if (videos.length) return videos.slice(0, 20);
    } catch (error) {
      errors.push(error.message);
    }
  }

  throw new Error(errors[0] || 'No se pudo buscar');
}

function makeSearchResultCard(result) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'card result-card';
  card.dataset.id = result.id;
  card.innerHTML = `
    <div class="thumb">
      <img src="${safeThumb(result.thumbnail, result.id)}" alt="" loading="lazy" referrerpolicy="no-referrer" />
      <span class="card-play" aria-hidden="true">▶</span>
      ${result.duration ? `<span class="card-duration">${fmtDuration(result.duration)}</span>` : ''}
    </div>
    <div class="card-body">
      <div class="card-title"></div>
      <div class="card-meta"></div>
    </div>
  `;
  card.querySelector('.card-title').textContent = result.title;
  card.querySelector('.card-meta').textContent = result.uploader;
  card.addEventListener('click', () => playSearchResult(result));
  return card;
}

function renderSearchResults(results) {
  const grid = document.getElementById('searchGrid');
  if (!grid) return;
  grid.replaceChildren(...results.map(makeSearchResultCard));
  document.getElementById('searchCount').textContent =
    `${results.length} ${results.length === 1 ? 'resultado' : 'resultados'}`;
  document.getElementById('searchStatus').textContent = '';
  document.getElementById('searchStatus').classList.remove('error');
  document.getElementById('searchEmpty').classList.add('hidden');
  document.getElementById('retrySearchBtn').classList.add('hidden');
}

function showSearchEmpty(title, copy, canRetry) {
  document.getElementById('searchEmptyTitle').textContent = title;
  document.getElementById('searchEmptyText').textContent = copy;
  document.getElementById('retrySearchBtn').classList.toggle('hidden', !canRetry);
  document.getElementById('searchEmpty').classList.remove('hidden');
  document.getElementById('searchGrid').replaceChildren();
  document.getElementById('searchCount').textContent = '';
  const status = document.getElementById('searchStatus');
  status.textContent = '';
  status.classList.remove('error');
}

function showSearchIdle() {
  switchView('search');
  document.getElementById('searchTitle').textContent = 'Buscar';
  document.getElementById('searchQueryLabel').textContent = '';
  showSearchEmpty('Busca algo', 'Escribí un nombre de video y aparecen resultados.', false);
  renderQueueUI();
}

function renderQueueUI() {
  const mini = document.getElementById('miniPlayer');
  const current = currentVideoId ? state.videos.find((video) => video.id === currentVideoId) : null;

  if (!mini) return;

  document.body.classList.toggle('has-player', Boolean(current));

  if (!current) {
    mini.classList.add('hidden');
  } else {
    mini.classList.remove('hidden');
    document.getElementById('miniTitle').textContent = current.title;
    document.getElementById('miniMeta').textContent = isPlaying ? 'Sonando' : (playerReady ? 'Pausado' : 'Cargando...');
    const playButton = document.getElementById('miniPlayPause');
    playButton.innerHTML = isPlaying ? ICON_PAUSE : ICON_PLAY;
    playButton.setAttribute('aria-label', isPlaying ? 'Pausar' : 'Reproducir');

    const upcoming = playContext.queue.slice(playContext.index + 1);
    document.getElementById('queueCount').textContent = String(upcoming.length);
    document.getElementById('searchHint').textContent = isPlaying
      ? 'Sonando: tocá un resultado para agregar a la cola.'
      : 'Tocá un resultado para reproducir.';
  }

  const queueModal = document.getElementById('queueModal');
  if (queueModal && !queueModal.classList.contains('hidden')) renderQueueModal();
}

function renderQueueModal() {
  const box = document.getElementById('queueList');
  if (!box) return;
  box.replaceChildren();

  const upcoming = playContext.queue.slice(playContext.index + 1);
  if (upcoming.length === 0) {
    box.innerHTML = '<p class="side-empty">La cola está vacía.</p>';
    return;
  }

  upcoming.forEach((id, offset) => {
    const globalIndex = playContext.index + 1 + offset;
    const video = state.videos.find((item) => item.id === id);
    if (!video) return;

    const row = document.createElement('div');
    row.className = 'queue-item';

    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'queue-play';
    play.innerHTML = '<img alt=""><div><strong class="queue-title"></strong><span class="queue-meta">Siguiente</span></div>';
    play.querySelector('img').src = safeThumb(video.thumbnail, video.id);
    play.querySelector('.queue-title').textContent = video.title;
    play.addEventListener('click', () => {
      closeModal('queueModal');
      playQueueItem(globalIndex, { autoplay: true });
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn queue-remove';
    remove.setAttribute('aria-label', 'Quitar de la cola');
    remove.textContent = '×';
    remove.addEventListener('click', () => removeQueueItem(globalIndex));

    row.append(play, remove);
    box.append(row);
  });
}

function openPlaylistPanel() {
  renderPlaylistPanel();
  openModal('playlistPanel');
}

function beginRowDrag(event, from, row) {
  dragState = {
    pointerId: event.pointerId,
    from,
    startX: event.clientX,
    startY: event.clientY,
    row,
    active: false,
    target: null
  };
  window.addEventListener('pointermove', moveRowDrag);
  window.addEventListener('pointerup', endRowDrag);
  window.addEventListener('pointercancel', endRowDrag);
}

function moveRowDrag(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) return;

  if (!dragState.active) {
    const distance = Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY);
    if (distance < 6) return;
    dragState.active = true;
    dragState.row.classList.add('dragging');
  }

  const element = document.elementFromPoint(event.clientX, event.clientY);
  const track = element && element.closest ? element.closest('.playlist-track') : null;

  if (track && track !== dragState.row) {
    if (dragState.target && dragState.target !== track) dragState.target.classList.remove('drag-over');
    dragState.target = track;
    track.classList.add('drag-over');
  } else if (dragState.target && dragState.target !== track) {
    dragState.target.classList.remove('drag-over');
    dragState.target = null;
  }
}

function endRowDrag(event) {
  if (!dragState) return;
  if (event.pointerId !== undefined && event.pointerId !== dragState.pointerId) return;

  window.removeEventListener('pointermove', moveRowDrag);
  window.removeEventListener('pointerup', endRowDrag);
  window.removeEventListener('pointercancel', endRowDrag);

  const { active, from, target, row } = dragState;
  row.classList.remove('dragging');
  if (target) target.classList.remove('drag-over');

  if (active) {
    suppressRowClick = true;
    setTimeout(() => { suppressRowClick = false; }, 50);
    reorderQueue(from, target ? Number(target.dataset.index) : from);
  }

  dragState = null;
}

function renderPlaylistPanel() {
  const box = document.getElementById('playlistTrackList');
  const empty = document.getElementById('playlistEmpty');
  const saveButton = document.getElementById('savePlaylistBtn');
  if (!box) return;

  box.replaceChildren();

  if (playContext.queue.length === 0) {
    if (empty) empty.classList.remove('hidden');
    if (saveButton) saveButton.disabled = true;
    return;
  }

  if (empty) empty.classList.add('hidden');
  if (saveButton) saveButton.disabled = false;

  playContext.queue.forEach((id, index) => {
    const video = state.videos.find((item) => item.id === id);
    if (!video) return;

    const row = document.createElement('div');
    row.className = 'queue-item playlist-track';
    row.dataset.index = String(index);
    row.setAttribute('aria-label', `Reordenar ${video.title}`);

    const handle = document.createElement('span');
    handle.className = 'drag-handle';
    handle.setAttribute('aria-hidden', 'true');
    handle.textContent = '⠿';

    const content = document.createElement('div');
    content.className = 'queue-play';
    content.innerHTML = '<img alt=""><div><strong class="queue-title"></strong><span class="queue-meta"></span></div>';
    content.querySelector('img').src = safeThumb(video.thumbnail, video.id);
    content.querySelector('.queue-title').textContent = video.title;
    content.querySelector('.queue-meta').textContent = index === playContext.index
      ? (isPlaying ? 'Sonando' : 'Actual')
      : 'Siguiente';

    row.addEventListener('click', () => {
      if (suppressRowClick) return;
      closeModal('playlistPanel');
      playQueueItem(index, { autoplay: true });
    });

    row.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      beginRowDrag(event, index, row);
    });

    row.append(handle, content);
    box.append(row);
  });
}

function reorderQueue(from, to) {
  if (!Number.isInteger(from) || !Number.isInteger(to)) return;
  if (from === to) return;
  if (from < 0 || from >= playContext.queue.length) return;
  if (to < 0 || to >= playContext.queue.length) return;

  const [item] = playContext.queue.splice(from, 1);
  playContext.queue.splice(to, 0, item);

  if (from < playContext.index && to >= playContext.index) playContext.index -= 1;
  else if (from > playContext.index && to <= playContext.index) playContext.index += 1;
  else if (from === playContext.index) playContext.index = to;

  renderQueueUI();
  renderPlaylistPanel();
  toast('Orden actualizado.');
}

function savePlaylist() {
  const ids = playContext.queue.filter((id) => state.videos.some((video) => video.id === id));
  if (ids.length === 0) {
    toast('La lista está vacía.');
    return;
  }

  let playlist = state.playlists.find((item) => item.name === 'Mi lista');
  if (playlist) {
    playlist.videoIds = ids;
    playlist.updatedAt = Date.now();
  } else {
    playlist = {
      id: uid(),
      name: 'Mi lista',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      videoIds: ids
    };
    state.playlists.unshift(playlist);
  }

  saveState();
  render();
  toast('Lista guardada.');
}

function removeQueueItem(globalIndex) {
  if (globalIndex <= playContext.index) return;
  playContext.queue.splice(globalIndex, 1);
  if (playContext.index > globalIndex) playContext.index -= 1;
  renderQueueUI();
  toast('Quitado de la cola.');
}

function clearQueue() {
  if (currentVideoId) {
    playContext.queue = [currentVideoId];
    playContext.index = 0;
  } else {
    playContext.queue = [];
    playContext.index = 0;
  }
  renderQueueUI();
  toast('Cola vaciada.');
}

function startPlayback(id) {
  if (!state.videos.some((video) => video.id === id)) return;
  playContext = { queue: [id], index: 0, playlistId: null };
  state.current = { videoId: id, playlistId: null, index: 0 };
  currentVideoId = id;
  saveState();
  renderQueueUI();
  loadVideo(id, { autoplay: true });
}

function addToQueue(id) {
  if (!id) return;
  if (id === currentVideoId) {
    toast('Ese video ya está sonando.');
    return;
  }
  if (playContext.queue.includes(id)) {
    toast('Ese video ya está en la cola.');
    return;
  }
  playContext.queue.push(id);
  renderQueueUI();
  toast('Agregado a la cola.');
}

function playSearchResult(result) {
  const existing = state.videos.find((video) => video.id === result.id);

  if (existing) {
    existing.title = result.title || existing.title;
    existing.uploader = result.uploader || existing.uploader;
    existing.thumbnail = safeThumb(result.thumbnail || existing.thumbnail, result.id);
    existing.duration = result.duration || existing.duration || 0;
    saveState();
  } else {
    state.videos.push({
      id: result.id,
      title: result.title,
      uploader: result.uploader,
      thumbnail: safeThumb(result.thumbnail, result.id),
      duration: result.duration || 0,
      addedAt: Date.now()
    });
    saveState();
  }

  if (isPlaying && currentVideoId) {
    addToQueue(result.id);
  } else {
    startPlayback(result.id);
  }
}

async function runSearch(rawQuery) {
  const query = rawQuery.trim();
  if (!query) {
    showSearchIdle();
    return;
  }

  const token = ++searchToken;
  switchView('search');
  document.getElementById('searchTitle').textContent = 'Resultados';
  document.getElementById('searchQueryLabel').textContent = `Para “${query}”`;
  document.getElementById('searchCount').textContent = '';
  document.getElementById('searchStatus').textContent = 'Buscando...';
  document.getElementById('searchStatus').classList.remove('error');
  document.getElementById('searchGrid').replaceChildren();
  document.getElementById('searchEmpty').classList.add('hidden');
  document.getElementById('retrySearchBtn').classList.add('hidden');

  try {
    const firstPage = await searchYouTubePage(query, 1);
    if (token !== searchToken) return;

    if (!firstPage.length) {
      showSearchEmpty('Sin resultados', 'Probá con otro término.', false);
      return;
    }

    renderSearchResults(firstPage);

    if (firstPage.length < 20 && token === searchToken) {
      searchYouTubePage(query, 2)
        .then((secondPage) => {
          if (token !== searchToken) return;
          const merged = mergeSearchResults(firstPage, secondPage);
          if (merged.length > firstPage.length) renderSearchResults(merged);
        })
        .catch(() => {});
    }
  } catch (error) {
    if (token !== searchToken) return;
    showSearchEmpty('No pude buscar', 'El servicio de búsqueda no respondió. Probá otra vez.', true);
    document.getElementById('searchStatus').textContent = 'No pude completar la búsqueda.';
    document.getElementById('searchStatus').classList.add('error');
  }
}

function handleCreatePlaylist() {
  const input = document.getElementById('playlistName');
  const status = document.getElementById('playlistStatus');
  const name = input.value.trim();

  if (!name) {
    status.textContent = 'Poné un nombre a la playlist.';
    status.className = 'status error';
    return;
  }

  const playlist = {
    id: uid(),
    name: name.slice(0, 120),
    createdAt: Date.now(),
    videoIds: pendingPlaylistAdd && currentVideoId ? [currentVideoId] : []
  };

  state.playlists.unshift(playlist);
  state.activePlaylistId = playlist.id;
  saveState();
  closeModal('playlistModal');
  render();
  switchView('playlist');
  toast(pendingPlaylistAdd ? 'Playlist creada y video agregado.' : 'Playlist creada.');
}

function deletePlaylist() {
  const playlist = state.playlists.find((item) => item.id === state.activePlaylistId);
  if (!playlist) return;

  const confirmed = window.confirm(
    `¿Eliminar la playlist "${playlist.name}"? Los videos no se borran de tu biblioteca.`
  );
  if (!confirmed) return;

  state.playlists = state.playlists.filter((item) => item.id !== playlist.id);
  if (state.activePlaylistId === playlist.id) state.activePlaylistId = null;

  if (state.current && state.current.playlistId === playlist.id) {
    state.current = null;
    playContext = { queue: [], index: 0, playlistId: null };
    currentVideoId = null;
    if (playerReady && player) {
      player.pauseVideo();
      updatePlayButton(false);
      setMediaPlaying(false);
    }
  }

  saveState();
  render();
  switchView('home');
  toast('Playlist eliminada.');
}

function movePlaylist(playlistId, from, delta) {
  const playlist = state.playlists.find((item) => item.id === playlistId);
  if (!playlist) return;
  const to = from + delta;
  if (to < 0 || to >= playlist.videoIds.length) return;

  [playlist.videoIds[from], playlist.videoIds[to]] = [playlist.videoIds[to], playlist.videoIds[from]];
  saveState();

  if (
    state.current &&
    state.current.playlistId === playlistId &&
    playContext.playlistId === playlistId
  ) {
    playContext.queue = [...playlist.videoIds];
    playContext.index = Math.max(0, playlist.videoIds.indexOf(state.current.videoId));
    saveState();
  }

  render();
}

function removeFromPlaylist(playlistId, index) {
  const playlist = state.playlists.find((item) => item.id === playlistId);
  if (!playlist || !playlist.videoIds[index]) return;

  const removedId = playlist.videoIds[index];
  playlist.videoIds.splice(index, 1);
  saveState();

  if (state.current && state.current.playlistId === playlistId) {
    if (state.current.videoId === removedId) {
      if (playlist.videoIds.length === 0) {
        playContext = { queue: [], index: 0, playlistId: playlist.id };
        state.current = null;
        currentVideoId = null;
        if (playerReady && player) {
          player.pauseVideo();
          updatePlayButton(false);
          setMediaPlaying(false);
        }
        render();
        switchView('playlist');
        toast('La playlist quedó vacía.');
        return;
      }

      const nextIndex = Math.min(index, playlist.videoIds.length - 1);
      state.current = {
        videoId: playlist.videoIds[nextIndex],
        playlistId: playlist.id,
        index: nextIndex
      };
      playContext = {
        queue: [...playlist.videoIds],
        index: nextIndex,
        playlistId: playlist.id
      };
      saveState();
      loadVideo(playlist.videoIds[nextIndex], { autoplay: true });
    } else {
      playContext.queue = [...playlist.videoIds];
      playContext.index = Math.max(0, playlist.videoIds.indexOf(state.current.videoId));
      saveState();
    }
  }

  render();
}

function addCurrentToPlaylist(playlistId) {
  if (!currentVideoId) return;
  addVideoToPlaylist(currentVideoId, playlistId);
}

function addVideoToPlaylist(videoId, playlistId) {
  const playlist = state.playlists.find((item) => item.id === playlistId);
  if (!playlist) return;
  if (!playlist.videoIds.includes(videoId)) {
    playlist.videoIds.push(videoId);
  }
  saveState();
  renderSaveModal();
  renderPlaylistList();
  closeModal('saveModal');
  toast(`Guardado en "${playlist.name}".`);
}

function closeSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('scrim').classList.add('hidden');
}

function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const scrim = document.getElementById('scrim');
  const open = sidebar.classList.toggle('open');
  scrim.classList.toggle('hidden', !open);
}

function switchView(name) {
  const views = {
    home: document.getElementById('view-home'),
    library: document.getElementById('view-library'),
    search: document.getElementById('view-search'),
    watch: document.getElementById('view-watch'),
    playlist: document.getElementById('view-playlist')
  };

  Object.entries(views).forEach(([key, element]) => {
    if (element) element.classList.toggle('hidden', key !== name);
  });

  document.querySelectorAll('.nav-item').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.view === name);
  });

  closeSidebar();

  if (name === 'playlist') {
    if (!state.playlists.some((playlist) => playlist.id === state.activePlaylistId)) {
      switchView('home');
      return;
    }
    renderPlaylistView();
  }
  if (name === 'watch') {
    const video = state.videos.find((item) => item.id === currentVideoId);
    if (video) updateWatch(video);
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function init() {
  const bgToggle = document.getElementById('bgToggle');
  bgToggle.checked = state.settings.background;
  updateBgStatus(
    state.settings.background
      ? 'Activo: reanudo la reproducción al volver.'
      : 'Desactivado.'
  );

  render();
  switchView('search');
  renderQueueUI();

  document.getElementById('homeBtn').addEventListener('click', () => switchView('home'));
  document.getElementById('addBtn').addEventListener('click', openAddModal);
  document.getElementById('newPlaylistBtn').addEventListener('click', () => openPlaylistModal(false));
  document.getElementById('searchInput').addEventListener('input', () => {
    const value = document.getElementById('searchInput').value.trim();
    clearTimeout(searchTimer);
    if (!value) {
      showSearchIdle();
      return;
    }
    if (value.length < 2) return;
    searchTimer = setTimeout(() => runSearch(value), 400);
  });

  document.getElementById('miniPlayPause').addEventListener('click', togglePlay);
  document.getElementById('miniPrev').addEventListener('click', playPrev);
  document.getElementById('miniNext').addEventListener('click', playNext);
  document.getElementById('miniMenuBtn').addEventListener('click', openPlaylistPanel);
  document.getElementById('savePlaylistBtn').addEventListener('click', savePlaylist);
  document.getElementById('queueBtn').addEventListener('click', () => {
    renderQueueModal();
    openModal('queueModal');
  });
  document.getElementById('clearQueueBtn').addEventListener('click', clearQueue);

  document.getElementById('searchInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      clearTimeout(searchTimer);
      runSearch(document.getElementById('searchInput').value);
    }
  });

  document.getElementById('retrySearchBtn').addEventListener('click', () => {
    runSearch(document.getElementById('searchInput').value);
  });

  document.querySelectorAll('.nav-item').forEach((button) => {
    button.addEventListener('click', () => switchView(button.dataset.view));
  });

  document.getElementById('menuBtn').addEventListener('click', openPlaylistPanel);
  document.getElementById('scrim').addEventListener('click', closeSidebar);

  document.getElementById('confirmAdd').addEventListener('click', handleAdd);
  document.getElementById('confirmPlaylist').addEventListener('click', handleCreatePlaylist);
  document.getElementById('saveNewPlaylist').addEventListener('click', () => {
    closeModal('saveModal');
    openPlaylistModal(true);
  });

  document.getElementById('prevBtn').addEventListener('click', playPrev);
  document.getElementById('nextBtn').addEventListener('click', playNext);
  document.getElementById('playPauseBtn').addEventListener('click', togglePlay);
  document.getElementById('loopBtn').addEventListener('click', toggleLoop);
  document.getElementById('shuffleBtn').addEventListener('click', toggleShuffle);
  document.getElementById('saveBtn').addEventListener('click', openSaveModal);

  document.getElementById('plPlayBtn').addEventListener('click', () => {
    if (state.activePlaylistId) startPlaylist(state.activePlaylistId, 0);
  });
  document.getElementById('plDeleteBtn').addEventListener('click', deletePlaylist);

  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-add]')) {
      event.preventDefault();
      openAddModal();
    }
    if (event.target.closest('[data-open-playlist]')) {
      event.preventDefault();
      openPlaylistModal(false);
    }
  });

  document.querySelectorAll('[data-close-modal]').forEach((button) => {
    button.addEventListener('click', () => {
      const modal = button.closest('.modal');
      if (modal) closeModal(modal.id);
    });
  });

  document.querySelectorAll('.modal').forEach((modal) => {
    modal.addEventListener('click', (event) => {
      if (event.target === modal) closeModal(modal.id);
    });
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      document.querySelectorAll('.modal:not(.hidden)').forEach((modal) => closeModal(modal.id));
    }
  });

  document.addEventListener('visibilitychange', handleVisibility);
  document.addEventListener('resume', handleVisibility);
}

init();

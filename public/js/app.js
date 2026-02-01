/**
 * Spotify Bed Controller v3.1
 * Enhanced with draggable sliders, like button, on-screen keyboard
 */

(function () {
    'use strict';

    // ============================================
    // STATE
    // ============================================

    const state = {
        authenticated: false,
        devices: [],
        currentDevice: null,
        playback: {
            isPlaying: false,
            shuffle: false,
            repeat: 'off',
            progress: 0,
            duration: 0,
            track: null,
            isLiked: false
        },
        ignorePollingUntil: 0,
        pollingInterval: null,
        // Search state
        searchResults: {
            tracks: [],
            artists: [],
            albums: [],
            playlists: []
        },
        searchFilter: 'all',
        // Library state
        library: {
            playlists: [],
            albums: [],
            artists: []
        },
        libraryFilter: 'all',
        // Context menu state
        contextTrack: null,
        // Playlists cache
        userPlaylists: [],
        // Keyboard state
        keyboardShift: false,
        activeInput: null,
        // Slider dragging
        isDraggingProgress: false,
        isDraggingVolume: false,
        // Playlist detail view
        playlistDetail: {
            uri: null,
            name: '',
            image: '',
            owner: '',
            tracks: [],
            shuffleEnabled: false
        },
        // Home content
        home: {
            featured: [],
            recentlyPlayed: [],
            newReleases: [],
            loaded: false
        }
    };

    // ============================================
    // DOM CACHE
    // ============================================

    const dom = {};

    function cacheDom() {
        dom.loginScreen = document.getElementById('loginScreen');
        dom.loginStatus = document.getElementById('loginStatus');
        dom.app = document.getElementById('app');

        dom.deviceSelector = document.getElementById('deviceSelector');
        dom.deviceIcon = document.getElementById('deviceIcon');
        dom.currentDeviceName = document.getElementById('currentDeviceName');
        dom.deviceModal = document.getElementById('deviceModal');
        dom.deviceList = document.getElementById('deviceList');
        dom.modalClose = document.getElementById('modalClose');

        dom.albumArt = document.getElementById('albumArt');
        dom.albumPlaceholder = document.getElementById('albumPlaceholder');
        dom.trackTitle = document.getElementById('trackTitle');
        dom.trackArtist = document.getElementById('trackArtist');
        dom.progressBar = document.getElementById('progressBar');
        dom.progressFill = document.getElementById('progressFill');
        dom.progressHandle = document.getElementById('progressHandle');
        dom.currentTime = document.getElementById('currentTime');
        dom.totalTime = document.getElementById('totalTime');

        dom.playBtn = document.getElementById('playBtn');
        dom.playIcon = document.getElementById('playIcon');
        dom.prevBtn = document.getElementById('prevBtn');
        dom.nextBtn = document.getElementById('nextBtn');
        dom.shuffleBtn = document.getElementById('shuffleBtn');
        dom.repeatBtn = document.getElementById('repeatBtn');
        dom.repeatIcon = document.getElementById('repeatIcon');

        dom.likeBtn = document.getElementById('likeBtn');
        dom.likeIcon = document.getElementById('likeIcon');
        dom.volumeSlider = document.getElementById('volumeSlider');
        dom.volumeFill = document.getElementById('volumeFill');
        dom.volumeHandle = document.getElementById('volumeHandle');
        dom.addToPlaylistBtn = document.getElementById('addToPlaylistBtn');

        dom.searchInput = document.getElementById('searchInput');
        dom.searchResults = document.getElementById('searchResults');
        dom.searchFilters = document.getElementById('searchFilters');
        dom.keyboardBtn = document.getElementById('keyboardBtn');

        dom.libraryList = document.getElementById('libraryList');
        dom.libraryFilters = document.getElementById('libraryFilters');
        dom.librarySearchInput = document.getElementById('librarySearchInput');
        dom.libraryKeyboardBtn = document.getElementById('libraryKeyboardBtn');

        dom.homeContent = document.getElementById('homeContent');

        dom.playlistModal = document.getElementById('playlistModal');
        dom.playlistModalClose = document.getElementById('playlistModalClose');
        dom.playlistSelectList = document.getElementById('playlistSelectList');
        dom.playlistSearchInput = document.getElementById('playlistSearchInput');

        // Playlist Detail Modal
        dom.playlistDetailModal = document.getElementById('playlistDetailModal');
        dom.playlistDetailBack = document.getElementById('playlistDetailBack');
        dom.playlistDetailClose = document.getElementById('playlistDetailClose');
        dom.playlistDetailTitle = document.getElementById('playlistDetailTitle');
        dom.playlistDetailImg = document.getElementById('playlistDetailImg');
        dom.playlistDetailName = document.getElementById('playlistDetailName');
        dom.playlistDetailMeta = document.getElementById('playlistDetailMeta');
        // Map owner to meta element since specific owner element doesn't exist
        dom.playlistDetailOwner = dom.playlistDetailMeta;
        dom.playlistShuffleBtn = document.getElementById('playlistShuffleBtn');
        dom.playlistPlayAllBtn = document.getElementById('playlistPlayAllBtn');
        dom.playlistTrackList = document.getElementById('playlistTrackList');

        dom.contextMenu = document.getElementById('contextMenu');
        dom.keyboard = document.getElementById('keyboard');

        dom.navTabs = document.querySelectorAll('.nav-tab');
        dom.tabContents = document.querySelectorAll('.tab-content');

        dom.toast = document.getElementById('toast');
    }

    // ============================================
    // UTILITIES
    // ============================================

    function formatTime(ms) {
        if (!ms || ms < 0) return '0:00';
        const seconds = Math.floor(ms / 1000);
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return mins + ':' + secs.toString().padStart(2, '0');
    }

    function escapeHtml(text) {
        if (!text) return '';
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    function showToast(message, type) {
        dom.toast.textContent = message;
        dom.toast.className = 'toast visible ' + (type || '');
        setTimeout(function () {
            dom.toast.classList.remove('visible');
        }, 2500);
    }

    /**
     * Extract clean Spotify URI from Sonos x-sonos-spotify format
     * Input: x-sonos-spotify:spotify:track:4iV5W9uYEdYUVa79Axb7Rh?sid=9&flags=8224&sn=1
     * Output: spotify:track:4iV5W9uYEdYUVa79Axb7Rh
     */
    function extractSpotifyUri(uri) {
        if (!uri) return null;

        // Already clean Spotify URI
        if (uri.startsWith('spotify:') && !uri.startsWith('x-sonos-spotify:')) {
            return uri.split('?')[0]; // Remove query params if any
        }

        // Extract from x-sonos-spotify format
        var match = uri.match(/spotify:(track|album|playlist|artist):([a-zA-Z0-9]+)/);
        if (match) {
            return 'spotify:' + match[1] + ':' + match[2];
        }

        return null;
    }

    /**
     * Extract Spotify track ID from URI
     * Works with both clean Spotify URIs and Sonos formatted URIs
     */
    function extractSpotifyTrackId(uri) {
        if (!uri) return null;

        var match = uri.match(/spotify:track:([a-zA-Z0-9]+)/);
        return match ? match[1] : null;
    }

    async function api(url, options) {
        options = options || {};
        try {
            const response = await fetch(url, {
                method: options.method || 'GET',
                headers: Object.assign({
                    'Content-Type': 'application/json'
                }, options.headers || {}),
                body: options.body
            });

            if (response.status === 401) {
                showLoginScreen();
                return null;
            }

            if (response.status === 204) {
                return { success: true };
            }

            if (!response.ok) {
                console.error('API error:', response.status);
                return null;
            }

            return await response.json();
        } catch (err) {
            console.error('API request failed:', err);
            return null;
        }
    }

    // ============================================
    // AUTH
    // ============================================

    async function checkAuth() {
        const data = await api('/api/auth/status');

        if (data && data.authenticated) {
            state.authenticated = true;
            showApp();
        } else {
            showLoginScreen();
        }
    }

    function showLoginScreen() {
        state.authenticated = false;
        dom.loginScreen.classList.remove('hidden');
        dom.app.classList.remove('active');

        if (state.pollingInterval) {
            clearInterval(state.pollingInterval);
            state.pollingInterval = null;
        }
        checkSonosStatus();
    }

    async function checkSonosStatus() {
        try {
            const response = await fetch('/api/sonos/zones');
            if (response.ok) {
                dom.loginStatus.textContent = '✓ Sonos connesso';
                dom.loginStatus.className = 'login-status success';
            } else {
                dom.loginStatus.textContent = '⚠ Sonos non disponibile';
                dom.loginStatus.className = 'login-status error';
            }
        } catch (err) {
            dom.loginStatus.textContent = '⚠ Sonos non connesso';
            dom.loginStatus.className = 'login-status error';
        }
    }

    function showApp() {
        dom.loginScreen.classList.add('hidden');
        dom.app.classList.add('active');

        loadDevices();
        loadLibrary();
        loadUserPlaylists();

        state.pollingInterval = setInterval(pollPlaybackState, 3000);
    }

    // ============================================
    // DEVICES
    // ============================================

    async function loadDevices() {
        const data = await api('/api/devices');

        if (!data || !data.devices) {
            showToast('Impossibile caricare dispositivi', 'error');
            return;
        }

        state.devices = data.devices;
        renderDeviceList();

        if (!state.currentDevice && state.devices.length > 0) {
            selectDevice(state.devices[0]);
        }
    }

    function renderDeviceList() {
        if (state.devices.length === 0) {
            dom.deviceList.innerHTML = '<div class="empty-state"><span>Nessun dispositivo</span></div>';
            return;
        }

        let html = '';
        state.devices.forEach(function (device) {
            const isActive = state.currentDevice && state.currentDevice.id === device.id && state.currentDevice.type === device.type;
            const isSonos = device.type === 'sonos';
            const iconPath = isSonos
                ? '<path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>'
                : '<path d="M20 18c1.1 0 1.99-.9 1.99-2L22 6c0-1.1-.9-2-2-2H4c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2H0v2h24v-2h-4zM4 6h16v10H4V6z"/>';

            html += '<div class="device-item ' + (isSonos ? 'sonos' : 'spotify') + (isActive ? ' active' : '') + '" data-id="' + escapeHtml(device.id) + '" data-type="' + device.type + '" data-name="' + escapeHtml(device.name) + '">';
            html += '<svg viewBox="0 0 24 24">' + iconPath + '</svg>';
            html += '<div class="device-item-info"><div class="device-item-name">' + escapeHtml(device.name) + '</div>';
            html += '<div class="device-item-type">' + (isSonos ? 'Sonos' : (device.model || 'Spotify')) + '</div></div>';
            html += '<svg class="check-icon" viewBox="0 0 24 24"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg></div>';
        });

        dom.deviceList.innerHTML = html;

        dom.deviceList.querySelectorAll('.device-item').forEach(function (el) {
            el.addEventListener('click', function () {
                selectDevice({
                    id: el.dataset.id,
                    type: el.dataset.type,
                    name: el.dataset.name
                });
                hideDeviceModal();
            });
        });
    }

    function selectDevice(device) {
        state.currentDevice = device;
        dom.currentDeviceName.textContent = device.name;

        if (device.type === 'sonos') {
            dom.deviceSelector.classList.add('sonos');
            dom.deviceIcon.innerHTML = '<path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>';
        } else {
            dom.deviceSelector.classList.remove('sonos');
            dom.deviceIcon.innerHTML = '<path d="M20 18c1.1 0 1.99-.9 1.99-2L22 6c0-1.1-.9-2-2-2H4c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2H0v2h24v-2h-4zM4 6h16v10H4V6z"/>';
        }

        renderDeviceList();
        pollPlaybackState();
        showToast(device.name + ' selezionato', 'success');
    }

    function showDeviceModal() {
        dom.deviceModal.classList.add('active');
        loadDevices();
    }

    function hideDeviceModal() {
        dom.deviceModal.classList.remove('active');
    }

    // ============================================
    // PLAYBACK STATE
    // ============================================

    async function pollPlaybackState() {
        if (!state.currentDevice || state.isDraggingProgress) return;

        const type = state.currentDevice.type;
        const deviceId = type === 'sonos' ? state.currentDevice.name : state.currentDevice.id;
        const data = await api('/api/playback/' + type + '/' + encodeURIComponent(deviceId));

        // Skip update if we are in the "ignore window" after user interaction
        // This prevents the UI from flipping back to old state due to API latency
        if (data && Date.now() > state.ignorePollingUntil) {
            updatePlaybackUI(data);
        }
    }

    function updatePlaybackUI(data) {
        state.playback.isPlaying = data.is_playing || false;
        state.playback.shuffle = data.shuffle_state || false;
        state.playback.repeat = data.repeat_state || 'off';
        state.playback.progress = data.progress_ms || 0;

        // Play icon
        dom.playIcon.innerHTML = state.playback.isPlaying
            ? '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>'
            : '<path d="M8 5v14l11-7z"/>';

        // Shuffle
        dom.shuffleBtn.classList.toggle('active', state.playback.shuffle);

        // Repeat
        dom.repeatBtn.classList.toggle('active', state.playback.repeat !== 'off');
        dom.repeatIcon.innerHTML = state.playback.repeat === 'track'
            ? '<path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z"/>'
            : '<path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/>';

        if (data.item) {
            const track = data.item;
            state.playback.duration = track.duration_ms || 0;
            state.playback.track = track;

            dom.trackTitle.textContent = track.name || 'Sconosciuto';

            let artists = '';
            if (track.artists && track.artists.length > 0) {
                artists = track.artists.map(function (a) { return a.name; }).join(', ');
            }
            dom.trackArtist.textContent = artists || 'Artista sconosciuto';

            const artUrl = track.album && track.album.images && track.album.images[0] ? track.album.images[0].url : null;
            if (artUrl) {
                dom.albumArt.src = artUrl;
                dom.albumArt.classList.add('visible');
                dom.albumPlaceholder.classList.add('hidden');
            } else {
                dom.albumArt.classList.remove('visible');
                dom.albumPlaceholder.classList.remove('hidden');
            }

            // Progress
            if (!state.isDraggingProgress) {
                const percent = state.playback.duration > 0 ? (state.playback.progress / state.playback.duration) * 100 : 0;
                dom.progressFill.style.width = percent + '%';
                dom.currentTime.textContent = formatTime(state.playback.progress);
                dom.totalTime.textContent = formatTime(state.playback.duration);
            }

            // Check if liked
            checkIfLiked(track.id);
        } else {
            dom.trackTitle.textContent = 'Nessuna traccia';
            dom.trackArtist.textContent = 'Seleziona qualcosa';
            dom.albumArt.classList.remove('visible');
            dom.albumPlaceholder.classList.remove('hidden');
            dom.progressFill.style.width = '0%';
            dom.currentTime.textContent = '0:00';
            dom.totalTime.textContent = '0:00';
            dom.likeBtn.classList.remove('active');
        }

        // Volume
        if (data.device && data.device.volume !== undefined && !state.isDraggingVolume) {
            dom.volumeFill.style.width = data.device.volume + '%';
        }
    }

    async function checkIfLiked(trackId) {
        // Validate track ID - must be a proper Spotify ID (alphanumeric, 22 chars)
        if (!trackId || typeof trackId !== 'string' || trackId.length < 10 || trackId.includes(':')) {
            dom.likeBtn.classList.remove('active');
            return;
        }

        const data = await api('/api/spotify/me/tracks/contains?ids=' + trackId);
        if (data && data[0]) {
            state.playback.isLiked = true;
            dom.likeBtn.classList.add('active');
            dom.likeIcon.innerHTML = '<path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>';
        } else {
            state.playback.isLiked = false;
            dom.likeBtn.classList.remove('active');
            dom.likeIcon.innerHTML = '<path d="M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55l-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z"/>';
        }
    }

    // ============================================
    // PLAYBACK CONTROLS
    // ============================================

    async function togglePlay() {
        if (!state.currentDevice) {
            showToast('Seleziona un dispositivo', 'error');
            return;
        }

        // Optimistic UI update for immediate feedback
        const wasPlaying = state.playback.isPlaying;
        state.playback.isPlaying = !wasPlaying;

        // Block polling updates for 2.5s to prevent flip-flopping due to latency
        state.ignorePollingUntil = Date.now() + 2500;

        // Update play icon immediately
        dom.playIcon.innerHTML = state.playback.isPlaying
            ? '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>'
            : '<path d="M8 5v14l11-7z"/>';

        const type = state.currentDevice.type;
        const name = state.currentDevice.name;

        try {
            if (type === 'sonos') {
                const endpoint = wasPlaying ? 'pause' : 'play';
                await api('/api/sonos/' + encodeURIComponent(name) + '/' + endpoint, { method: 'POST' });
            } else {
                if (wasPlaying) {
                    await api('/api/spotify/me/player/pause', { method: 'PUT' });
                } else {
                    await api('/api/spotify/me/player/play', { method: 'PUT' });
                }
            }
        } catch (err) {
            // Revert on error
            state.ignorePollingUntil = 0; // Resume polling immediately on error
            state.playback.isPlaying = wasPlaying;
            dom.playIcon.innerHTML = state.playback.isPlaying
                ? '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>'
                : '<path d="M8 5v14l11-7z"/>';
        }

        // No explicit timeout needed, normal polling will resume after ignorePollingUntil
    }

    async function nextTrack() {
        if (!state.currentDevice) return;

        const type = state.currentDevice.type;
        const name = state.currentDevice.name;

        if (type === 'sonos') {
            await api('/api/sonos/' + encodeURIComponent(name) + '/next', { method: 'POST' });
        } else {
            await api('/api/spotify/me/player/next', { method: 'POST' });
        }

        setTimeout(pollPlaybackState, 300);
    }

    async function prevTrack() {
        if (!state.currentDevice) return;

        const type = state.currentDevice.type;
        const name = state.currentDevice.name;

        if (type === 'sonos') {
            await api('/api/sonos/' + encodeURIComponent(name) + '/previous', { method: 'POST' });
        } else {
            await api('/api/spotify/me/player/previous', { method: 'POST' });
        }

        setTimeout(pollPlaybackState, 300);
    }

    async function toggleShuffle() {
        if (!state.currentDevice) return;

        const type = state.currentDevice.type;
        const name = state.currentDevice.name;
        const newState = !state.playback.shuffle;

        if (type === 'sonos') {
            await api('/api/sonos/' + encodeURIComponent(name) + '/shuffle/' + (newState ? 'on' : 'off'), { method: 'POST' });
        } else {
            await api('/api/spotify/me/player/shuffle?state=' + newState, { method: 'PUT' });
        }

        state.playback.shuffle = newState;
        dom.shuffleBtn.classList.toggle('active', newState);
    }

    async function toggleRepeat() {
        if (!state.currentDevice) return;

        const type = state.currentDevice.type;
        const name = state.currentDevice.name;
        const states = ['off', 'context', 'track'];
        const currentIndex = states.indexOf(state.playback.repeat);
        const newState = states[(currentIndex + 1) % 3];

        if (type === 'sonos') {
            const sonosMode = newState === 'track' ? 'one' : newState === 'context' ? 'all' : 'none';
            await api('/api/sonos/' + encodeURIComponent(name) + '/repeat/' + sonosMode, { method: 'POST' });
        } else {
            await api('/api/spotify/me/player/repeat?state=' + newState, { method: 'PUT' });
        }

        state.playback.repeat = newState;
        dom.repeatBtn.classList.toggle('active', newState !== 'off');
    }

    async function toggleLike() {
        if (!state.playback.track) return;

        // Get track ID - use direct ID if available, otherwise extract from URI
        var trackId = state.playback.track.id;
        if (!trackId && state.playback.track.uri) {
            trackId = extractSpotifyTrackId(state.playback.track.uri);
        }

        if (!trackId) {
            showToast('Nessun brano Spotify in riproduzione', 'error');
            return;
        }

        if (state.playback.isLiked) {
            await api('/api/spotify/me/tracks?ids=' + trackId, { method: 'DELETE' });
            state.playback.isLiked = false;
            dom.likeBtn.classList.remove('active');
            dom.likeIcon.innerHTML = '<path d="M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55l-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z"/>';
            showToast('Rimosso dai preferiti', 'success');
        } else {
            await api('/api/spotify/me/tracks?ids=' + trackId, { method: 'PUT' });
            state.playback.isLiked = true;
            dom.likeBtn.classList.add('active');
            dom.likeIcon.innerHTML = '<path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>';
            showToast('Aggiunto ai preferiti ❤️', 'success');
        }
    }

    // ============================================
    // DRAGGABLE PROGRESS BAR
    // ============================================

    function initProgressSlider() {
        const bar = dom.progressBar;

        function getPercent(e) {
            const rect = bar.getBoundingClientRect();
            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        }

        function updateProgress(percent) {
            dom.progressFill.style.width = (percent * 100) + '%';
            const position = percent * state.playback.duration;
            dom.currentTime.textContent = formatTime(position);
        }

        async function seek(percent) {
            if (!state.currentDevice || !state.playback.duration) return;

            const position = Math.floor(percent * state.playback.duration);
            const type = state.currentDevice.type;
            const name = state.currentDevice.name;

            if (type === 'sonos') {
                const seconds = Math.floor(position / 1000);
                await api('/api/sonos/' + encodeURIComponent(name) + '/seek/' + seconds, { method: 'POST' });
            } else {
                await api('/api/spotify/me/player/seek?position_ms=' + position, { method: 'PUT' });
            }

            state.playback.progress = position;
        }

        function onStart(e) {
            e.preventDefault();
            state.isDraggingProgress = true;
            bar.classList.add('dragging');
            updateProgress(getPercent(e));
        }

        function onMove(e) {
            if (!state.isDraggingProgress) return;
            e.preventDefault();
            updateProgress(getPercent(e));
        }

        function onEnd(e) {
            if (!state.isDraggingProgress) return;
            state.isDraggingProgress = false;
            bar.classList.remove('dragging');
            const percent = getPercent(e.changedTouches ? e.changedTouches[0] : e);
            seek(percent);
        }

        bar.addEventListener('mousedown', onStart);
        bar.addEventListener('touchstart', onStart, { passive: false });
        document.addEventListener('mousemove', onMove);
        document.addEventListener('touchmove', onMove, { passive: false });
        document.addEventListener('mouseup', onEnd);
        document.addEventListener('touchend', onEnd);
    }

    // ============================================
    // DRAGGABLE VOLUME SLIDER
    // ============================================

    function initVolumeSlider() {
        const bar = dom.volumeSlider;

        function getPercent(e) {
            const rect = bar.getBoundingClientRect();
            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        }

        function updateVolume(percent) {
            dom.volumeFill.style.width = (percent * 100) + '%';
        }

        async function setVolume(percent) {
            if (!state.currentDevice) return;

            const volume = Math.round(percent * 100);
            const type = state.currentDevice.type;
            const name = state.currentDevice.name;

            if (type === 'sonos') {
                await api('/api/sonos/' + encodeURIComponent(name) + '/volume/' + volume, { method: 'POST' });
            } else {
                await api('/api/spotify/me/player/volume?volume_percent=' + volume, { method: 'PUT' });
            }
        }

        function onStart(e) {
            e.preventDefault();
            state.isDraggingVolume = true;
            bar.classList.add('dragging');
            updateVolume(getPercent(e));
        }

        function onMove(e) {
            if (!state.isDraggingVolume) return;
            e.preventDefault();
            updateVolume(getPercent(e));
        }

        function onEnd(e) {
            if (!state.isDraggingVolume) return;
            state.isDraggingVolume = false;
            bar.classList.remove('dragging');
            const percent = getPercent(e.changedTouches ? e.changedTouches[0] : e);
            setVolume(percent);
        }

        bar.addEventListener('mousedown', onStart);
        bar.addEventListener('touchstart', onStart, { passive: false });
        document.addEventListener('mousemove', onMove);
        document.addEventListener('touchmove', onMove, { passive: false });
        document.addEventListener('mouseup', onEnd);
        document.addEventListener('touchend', onEnd);
    }

    // ============================================
    // ON-SCREEN KEYBOARD
    // ============================================

    function showKeyboard(inputElement) {
        state.activeInput = inputElement;
        dom.keyboard.classList.remove('hidden');
        inputElement.focus();
    }

    function hideKeyboard() {
        dom.keyboard.classList.add('hidden');
        state.activeInput = null;
    }

    function handleKeyPress(key) {
        if (!state.activeInput) return;

        if (key === 'done') {
            hideKeyboard();
            // Trigger search
            if (state.activeInput === dom.searchInput) {
                search(dom.searchInput.value);
            } else if (state.activeInput === dom.librarySearchInput) {
                renderLibrary();
            }
            return;
        }

        if (key === 'backspace') {
            state.activeInput.value = state.activeInput.value.slice(0, -1);
        } else if (key === 'shift') {
            state.keyboardShift = !state.keyboardShift;
            updateKeyboardCase();
        } else {
            let char = key;
            if (state.keyboardShift) {
                char = key.toUpperCase();
                state.keyboardShift = false;
                updateKeyboardCase();
            }
            state.activeInput.value += char;
        }

        // Trigger search as you type
        if (state.activeInput === dom.searchInput) {
            debounceSearch(dom.searchInput.value);
        } else if (state.activeInput === dom.librarySearchInput) {
            renderLibrary();
        }
    }

    function updateKeyboardCase() {
        dom.keyboard.querySelectorAll('.key').forEach(function (key) {
            if (key.dataset.key.length === 1) {
                key.textContent = state.keyboardShift ? key.dataset.key.toUpperCase() : key.dataset.key;
            }
        });
    }

    // ============================================
    // SEARCH
    // ============================================

    let searchTimeout = null;

    function debounceSearch(query) {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(function () { search(query); }, 400);
    }

    async function search(query) {
        if (!query.trim()) {
            dom.searchResults.innerHTML = '<div class="empty-state"><svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg><span>Cerca la tua musica</span></div>';
            return;
        }

        dom.searchResults.innerHTML = '<div class="loading"><div class="spinner"></div></div>';

        const data = await api('/api/spotify/search?q=' + encodeURIComponent(query) + '&type=track,artist,album,playlist&limit=10');

        if (!data) {
            dom.searchResults.innerHTML = '<div class="empty-state"><span>Errore di ricerca</span></div>';
            return;
        }

        state.searchResults = {
            tracks: data.tracks ? data.tracks.items.filter(Boolean) : [],
            artists: data.artists ? data.artists.items.filter(Boolean) : [],
            albums: data.albums ? data.albums.items.filter(Boolean) : [],
            playlists: data.playlists ? data.playlists.items.filter(Boolean) : []
        };

        renderSearchResults();
    }

    function renderSearchResults() {
        const filter = state.searchFilter;
        let html = '';
        let hasResults = false;

        // Tracks
        if ((filter === 'all' || filter === 'track') && state.searchResults.tracks.length > 0) {
            hasResults = true;
            html += '<div class="results-section">';
            if (filter === 'all') html += '<div class="section-title">Brani</div>';
            html += '<div class="track-list">';
            const tracks = filter === 'all' ? state.searchResults.tracks.slice(0, 5) : state.searchResults.tracks;
            tracks.forEach(function (track) {
                if (track) html += renderTrackItem(track);
            });
            html += '</div></div>';
        }

        // Artists
        if ((filter === 'all' || filter === 'artist') && state.searchResults.artists.length > 0) {
            hasResults = true;
            html += '<div class="results-section">';
            if (filter === 'all') html += '<div class="section-title">Artisti</div>';
            html += '<div class="card-grid artist-grid">';
            const artists = filter === 'all' ? state.searchResults.artists.slice(0, 4) : state.searchResults.artists;
            artists.forEach(function (artist) {
                if (artist) html += renderArtistCard(artist);
            });
            html += '</div></div>';
        }

        // Albums
        if ((filter === 'all' || filter === 'album') && state.searchResults.albums.length > 0) {
            hasResults = true;
            html += '<div class="results-section">';
            if (filter === 'all') html += '<div class="section-title">Album</div>';
            html += '<div class="card-grid">';
            const albums = filter === 'all' ? state.searchResults.albums.slice(0, 4) : state.searchResults.albums;
            albums.forEach(function (album) {
                if (album) html += renderAlbumCard(album);
            });
            html += '</div></div>';
        }

        // Playlists
        if ((filter === 'all' || filter === 'playlist') && state.searchResults.playlists.length > 0) {
            hasResults = true;
            html += '<div class="results-section">';
            if (filter === 'all') html += '<div class="section-title">Playlist</div>';
            html += '<div class="card-grid">';
            const playlists = filter === 'all' ? state.searchResults.playlists.slice(0, 4) : state.searchResults.playlists;
            playlists.forEach(function (playlist) {
                if (playlist) html += renderPlaylistCard(playlist);
            });
            html += '</div></div>';
        }

        if (!hasResults) {
            html = '<div class="empty-state"><span>Nessun risultato</span></div>';
        }

        dom.searchResults.innerHTML = html;
        attachSearchEventListeners();
    }

    function renderTrackItem(track) {
        if (!track) return '';
        const imgUrl = track.album && track.album.images && track.album.images[2] ? track.album.images[2].url : '';
        const artists = track.artists ? track.artists.map(function (a) { return a.name; }).join(', ') : '';
        const duration = formatTime(track.duration_ms);

        return '<div class="track-item" data-uri="' + track.uri + '" data-track=\'' + escapeHtml(JSON.stringify({
            uri: track.uri,
            name: track.name,
            artists: artists,
            image: imgUrl
        })) + '\'>' +
            '<img class="track-img" src="' + imgUrl + '" alt="">' +
            '<div class="track-info-row">' +
            '<div class="track-name">' + escapeHtml(track.name) + '</div>' +
            '<div class="track-meta">' + escapeHtml(artists) + '</div>' +
            '</div>' +
            '<span class="track-duration">' + duration + '</span>' +
            '<button class="track-menu-btn" data-uri="' + track.uri + '">' +
            '<svg viewBox="0 0 24 24"><path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>' +
            '</button>' +
            '</div>';
    }

    function renderArtistCard(artist) {
        if (!artist) return '';
        const imgUrl = artist.images && artist.images[0] ? artist.images[0].url : '';
        return '<div class="card artist-card" data-uri="' + artist.uri + '">' +
            '<div class="card-img-wrap artist-img-wrap"><img class="card-img" src="' + imgUrl + '" alt=""></div>' +
            '<div class="card-name">' + escapeHtml(artist.name) + '</div>' +
            '<div class="card-type">Artista</div></div>';
    }

    function renderAlbumCard(album) {
        if (!album) return '';
        const imgUrl = album.images && album.images[0] ? album.images[0].url : '';
        const artist = album.artists && album.artists[0] ? album.artists[0].name : '';
        return '<div class="card" data-uri="' + album.uri + '">' +
            '<div class="card-img-wrap"><img class="card-img" src="' + imgUrl + '" alt=""></div>' +
            '<div class="card-name">' + escapeHtml(album.name) + '</div>' +
            '<div class="card-type">' + escapeHtml(artist) + '</div></div>';
    }

    function renderPlaylistCard(playlist) {
        if (!playlist) return '';
        const imgUrl = playlist.images && playlist.images[0] ? playlist.images[0].url : '';
        return '<div class="card" data-uri="' + playlist.uri + '">' +
            '<div class="card-img-wrap"><img class="card-img" src="' + imgUrl + '" alt=""></div>' +
            '<div class="card-name">' + escapeHtml(playlist.name) + '</div>' +
            '<div class="card-type">' + (playlist.owner ? playlist.owner.display_name : 'Playlist') + '</div></div>';
    }

    function attachSearchEventListeners() {
        dom.searchResults.querySelectorAll('.track-item').forEach(function (el) {
            el.addEventListener('click', function (e) {
                if (e.target.closest('.track-menu-btn')) return;
                playContent(el.dataset.uri, null);
            });
        });

        dom.searchResults.querySelectorAll('.track-menu-btn').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                const trackEl = btn.closest('.track-item');
                const trackData = JSON.parse(trackEl.dataset.track);
                showContextMenu(e, trackData);
            });
        });

        dom.searchResults.querySelectorAll('.card').forEach(function (el) {
            el.addEventListener('click', function () {
                const uri = el.dataset.uri;
                // Open detail view for playlists, albums, and artists
                if (uri.includes(':playlist:') || uri.includes(':album:')) {
                    openPlaylistDetail(uri);
                } else if (uri.includes(':artist:')) {
                    openArtistDetail(uri);
                } else {
                    playContent(null, uri);
                }
            });
        });
    }

    // ============================================
    // HOME
    // ============================================

    async function loadHomeContent() {
        if (!dom.homeContent) return;

        dom.homeContent.innerHTML = '<div class="loading"><div class="spinner"></div></div>';

        try {
            // Fetch user's personalized data
            const [recentRes, topArtistsRes, topTracksRes] = await Promise.all([
                fetch('/api/spotify/me/player/recently-played?limit=20'),
                fetch('/api/spotify/me/top/artists?limit=10&time_range=short_term'),
                fetch('/api/spotify/me/top/tracks?limit=10&time_range=short_term')
            ]);

            // Parse responses
            state.home.recentlyPlayed = [];
            state.home.topArtists = [];
            state.home.topTracks = [];
            state.home.recommendations = [];

            // Recently played albums
            if (recentRes.ok) {
                const recentData = await recentRes.json();
                const seen = new Set();
                state.home.recentlyPlayed = (recentData.items || [])
                    .filter(item => {
                        if (!item.track?.album) return false;
                        const key = item.track.album.uri;
                        if (seen.has(key)) return false;
                        seen.add(key);
                        return true;
                    })
                    .slice(0, 10)
                    .map(item => item.track.album);
            }

            // Top artists
            if (topArtistsRes.ok) {
                const artistsData = await topArtistsRes.json();
                state.home.topArtists = (artistsData.items || []).filter(a => a !== null);
            }

            // Top tracks
            if (topTracksRes.ok) {
                const tracksData = await topTracksRes.json();
                state.home.topTracks = (tracksData.items || []).filter(t => t !== null);
            }

            // Get related playlists based on top artist (Recommendations API is deprecated)
            if (state.home.topArtists.length > 0) {
                const seedArtist = state.home.topArtists[0];
                try {
                    // Search for playlists related to the top artist
                    const searchRes = await fetch(`/api/spotify/search?q=${encodeURIComponent(seedArtist.name)}&type=playlist&limit=10`);
                    if (searchRes.ok) {
                        const searchData = await searchRes.json();
                        // Filter nulls and ensure we have images
                        state.home.recommendations = (searchData.playlists?.items || [])
                            .filter(p => p !== null && p.images && p.images.length > 0);
                        state.home.recommendationsType = 'playlist'; // Flag to handle rendering
                    }
                } catch (e) {
                    console.error('Error fetching related playlists:', e);
                    state.home.recommendations = [];
                }
            } else {
                state.home.recommendations = [];
            }

            state.home.loaded = true;
            renderHomeContent();

        } catch (err) {
            console.error('Error loading home content:', err);
            dom.homeContent.innerHTML = '<div class="empty-state">Errore nel caricamento</div>';
        }
    }

    function renderHomeContent() {
        let html = '';

        // Recently Played section
        if (state.home.recentlyPlayed.length > 0) {
            html += '<div class="home-section">';
            html += '<div class="home-section-title">Ascoltati di recente</div>';
            html += '<div class="home-scroll-container">';
            state.home.recentlyPlayed.forEach(function (album) {
                const img = album.images && album.images[0] ? album.images[0].url : '';
                const artist = album.artists && album.artists[0] ? album.artists[0].name : '';
                html += '<div class="home-card" data-uri="' + album.uri + '">' +
                    '<img class="home-card-img" src="' + img + '" alt="">' +
                    '<div class="home-card-name">' + escapeHtml(album.name) + '</div>' +
                    '<div class="home-card-sub">' + escapeHtml(artist) + '</div>' +
                    '</div>';
            });
            html += '</div></div>';
        }

        // Top Artists section
        if (state.home.topArtists && state.home.topArtists.length > 0) {
            html += '<div class="home-section">';
            html += '<div class="home-section-title">I tuoi artisti preferiti</div>';
            html += '<div class="home-scroll-container">';
            state.home.topArtists.forEach(function (artist) {
                const img = artist.images && artist.images[0] ? artist.images[0].url : '';
                html += '<div class="home-card home-card-artist" data-uri="' + artist.uri + '">' +
                    '<img class="home-card-img home-card-img-round" src="' + img + '" alt="">' +
                    '<div class="home-card-name">' + escapeHtml(artist.name) + '</div>' +
                    '<div class="home-card-sub">Artista</div>' +
                    '</div>';
            });
            html += '</div></div>';
        }

        // Recommendations / Related Playlists
        if (state.home.recommendations.length > 0) {
            html += `
                <div class="home-section">
                    <div class="home-section-title">Consigliati per te</div>
                    <div class="home-scroll-container">
            `;

            if (state.home.recommendationsType === 'playlist') {
                // Render Playlists
                state.home.recommendations.forEach(playlist => {
                    const image = playlist.images[0]?.url || 'assets/default-art.png';
                    const owner = playlist.owner?.display_name || 'Spotify';
                    html += `
                        <div class="home-card" onclick="openPlaylistDetail('${playlist.uri}')">
                            <img src="${image}" class="home-card-img" loading="lazy">
                            <div class="home-card-name">${playlist.name}</div>
                            <div class="home-card-desc">Di ${owner}</div>
                        </div>
                    `;
                });
            } else {
                // Fallback for Tracks (legacy or if we switch back)
                state.home.recommendations.forEach(track => {
                    const image = track.album.images[0]?.url || 'assets/default-art.png';
                    html += `
                        <div class="home-card" onclick="playSpotify('spotify:track:${track.id}')">
                            <img src="${image}" class="home-card-img" loading="lazy">
                            <div class="home-card-name">${track.name}</div>
                            <div class="home-card-desc">${track.artists[0].name}</div>
                        </div>
                    `;
                });
            }

            html += `
                    </div>
                </div>
            `;
        }

        // Top Tracks section
        if (state.home.topTracks && state.home.topTracks.length > 0) {
            html += '<div class="home-section">';
            html += '<div class="home-section-title">I tuoi brani preferiti</div>';
            html += '<div class="home-scroll-container">';
            state.home.topTracks.forEach(function (track) {
                const img = track.album?.images?.[0]?.url || '';
                const artist = track.artists && track.artists[0] ? track.artists[0].name : '';
                html += '<div class="home-card" data-uri="' + track.uri + '" data-track="true">' +
                    '<img class="home-card-img" src="' + img + '" alt="">' +
                    '<div class="home-card-name">' + escapeHtml(track.name) + '</div>' +
                    '<div class="home-card-sub">' + escapeHtml(artist) + '</div>' +
                    '</div>';
            });
            html += '</div></div>';
        }

        // Featured Playlists section
        if (state.home.featured.length > 0) {
            html += '<div class="home-section">';
            html += '<div class="home-section-title">Playlist in evidenza</div>';
            html += '<div class="home-scroll-container">';
            state.home.featured.forEach(function (playlist) {
                const img = playlist.images && playlist.images[0] ? playlist.images[0].url : '';
                html += '<div class="home-card" data-uri="' + playlist.uri + '">' +
                    '<img class="home-card-img" src="' + img + '" alt="">' +
                    '<div class="home-card-name">' + escapeHtml(playlist.name) + '</div>' +
                    '<div class="home-card-sub">' + escapeHtml(playlist.description || playlist.owner?.display_name || '') + '</div>' +
                    '</div>';
            });
            html += '</div></div>';
        }

        // New Releases section
        if (state.home.newReleases.length > 0) {
            html += '<div class="home-section">';
            html += '<div class="home-section-title">Nuove uscite</div>';
            html += '<div class="home-scroll-container">';
            state.home.newReleases.forEach(function (album) {
                const img = album.images && album.images[0] ? album.images[0].url : '';
                const artist = album.artists && album.artists[0] ? album.artists[0].name : '';
                html += '<div class="home-card" data-uri="' + album.uri + '">' +
                    '<img class="home-card-img" src="' + img + '" alt="">' +
                    '<div class="home-card-name">' + escapeHtml(album.name) + '</div>' +
                    '<div class="home-card-sub">' + escapeHtml(artist) + '</div>' +
                    '</div>';
            });
            html += '</div></div>';
        }

        if (html === '') {
            html = '<div class="empty-state">Nessun contenuto disponibile</div>';
        }

        dom.homeContent.innerHTML = html;

        // Add click handlers
        dom.homeContent.querySelectorAll('.home-card').forEach(function (el) {
            el.addEventListener('click', function () {
                const uri = el.dataset.uri;
                const isTrack = el.dataset.track === 'true';

                if (isTrack) {
                    // Play track directly
                    playTrack(uri);
                } else if (uri.includes(':album:') || uri.includes(':playlist:')) {
                    openPlaylistDetail(uri);
                } else if (uri.includes(':artist:')) {
                    openArtistDetail(uri);
                }
            });
        });
    }

    // ============================================
    // LIBRARY
    // ============================================

    async function loadLibrary() {
        dom.libraryList.innerHTML = '<div class="loading"><div class="spinner"></div></div>';

        const [playlistsData, albumsData, artistsData] = await Promise.all([
            api('/api/spotify/me/playlists?limit=50'),
            api('/api/spotify/me/albums?limit=50'),
            api('/api/spotify/me/following?type=artist&limit=50')
        ]);

        state.library.playlists = playlistsData && playlistsData.items ? playlistsData.items.filter(Boolean) : [];
        state.library.albums = albumsData && albumsData.items ? albumsData.items.filter(Boolean).map(function (i) { return i.album; }) : [];
        state.library.artists = artistsData && artistsData.artists && artistsData.artists.items ? artistsData.artists.items.filter(Boolean) : [];

        renderLibrary();
    }

    function renderLibrary() {
        const filter = state.libraryFilter;
        const searchQuery = dom.librarySearchInput ? dom.librarySearchInput.value.toLowerCase() : '';
        let html = '';

        // Liked Songs
        html += '<div class="library-item liked-songs" data-uri="spotify:collection:tracks">' +
            '<div class="library-item-img liked-img"><svg viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></div>' +
            '<div class="library-item-info"><div class="library-item-name">Brani che ti piacciono</div><div class="library-item-meta">Playlist</div></div></div>';

        // Playlists
        if (filter === 'all' || filter === 'playlist') {
            state.library.playlists.forEach(function (p) {
                if (!p) return;
                if (searchQuery && !p.name.toLowerCase().includes(searchQuery)) return;
                const pImg = p.images && p.images[0] ? p.images[0].url : '';
                html += '<div class="library-item" data-uri="' + p.uri + '">' +
                    '<img class="library-item-img" src="' + pImg + '" alt="">' +
                    '<div class="library-item-info"><div class="library-item-name">' + escapeHtml(p.name) + '</div>' +
                    '<div class="library-item-meta">Playlist • ' + (p.owner ? p.owner.display_name : '') + '</div></div></div>';
            });
        }

        // Albums
        if (filter === 'all' || filter === 'album') {
            state.library.albums.forEach(function (a) {
                if (!a) return;
                if (searchQuery && !a.name.toLowerCase().includes(searchQuery)) return;
                const aImg = a.images && a.images[0] ? a.images[0].url : '';
                const aArtist = a.artists && a.artists[0] ? a.artists[0].name : '';
                html += '<div class="library-item" data-uri="' + a.uri + '">' +
                    '<img class="library-item-img" src="' + aImg + '" alt="">' +
                    '<div class="library-item-info"><div class="library-item-name">' + escapeHtml(a.name) + '</div>' +
                    '<div class="library-item-meta">Album • ' + escapeHtml(aArtist) + '</div></div></div>';
            });
        }

        // Artists
        if (filter === 'all' || filter === 'artist') {
            state.library.artists.forEach(function (ar) {
                if (!ar) return;
                if (searchQuery && !ar.name.toLowerCase().includes(searchQuery)) return;
                const arImg = ar.images && ar.images[0] ? ar.images[0].url : '';
                html += '<div class="library-item" data-uri="' + ar.uri + '">' +
                    '<img class="library-item-img artist-img" src="' + arImg + '" alt="">' +
                    '<div class="library-item-info"><div class="library-item-name">' + escapeHtml(ar.name) + '</div>' +
                    '<div class="library-item-meta">Artista</div></div></div>';
            });
        }

        dom.libraryList.innerHTML = html;

        dom.libraryList.querySelectorAll('.library-item').forEach(function (el) {
            el.addEventListener('click', function () {
                const uri = el.dataset.uri;
                // For playlists, albums, and artists, open detail view
                // For liked songs, play directly
                if (uri.includes(':playlist:') || uri.includes(':album:')) {
                    openPlaylistDetail(uri);
                } else if (uri.includes(':artist:')) {
                    openArtistDetail(uri);
                } else {
                    playContent(null, uri);
                }
            });
        });
    }

    // ============================================
    // ARTIST DETAIL
    // ============================================

    async function openArtistDetail(uri) {
        const id = uri.split(':')[2];

        // Reset modal header first to prevent showing old data
        dom.playlistDetailTitle.textContent = 'Artista';
        dom.playlistDetailImg.src = '';
        dom.playlistDetailName.textContent = 'Caricamento...';
        dom.playlistDetailOwner.textContent = '';

        // Show modal with loading state
        dom.playlistDetailModal.classList.add('active');
        dom.playlistTrackList.innerHTML = '<div class="loading"><div class="spinner"></div></div>';

        // Reset shuffle state
        state.playlistDetail.shuffleEnabled = false;
        dom.playlistShuffleBtn.classList.remove('active');

        try {
            // Fetch artist details, top tracks, albums, and search for related playlists
            const [artistRes, topTracksRes, albumsRes] = await Promise.all([
                fetch(`/api/spotify/artists/${id}`),
                fetch(`/api/spotify/artists/${id}/top-tracks?market=IT`),
                fetch(`/api/spotify/artists/${id}/albums?include_groups=album,single&market=IT&limit=50`)
            ]);

            if (!artistRes.ok) throw new Error('Failed to fetch artist details');

            const artist = await artistRes.json();
            const topTracks = topTracksRes.ok ? await topTracksRes.json() : { tracks: [] };
            const albums = albumsRes.ok ? await albumsRes.json() : { items: [] };

            // Fetch related playlists by searching
            let relatedPlaylists = [];
            try {
                const playlistRes = await fetch(`/api/spotify/search?q=${encodeURIComponent(artist.name)}&type=playlist&limit=10`);
                if (playlistRes.ok) {
                    const playlistData = await playlistRes.json();
                    // Filter out null items from search results
                    relatedPlaylists = (playlistData.playlists?.items || []).filter(p => p !== null);
                }
            } catch (e) { /* ignore playlist search errors */ }

            // Separate albums and singles
            const artistAlbums = albums.items ? albums.items.filter(a => a.album_type === 'album') : [];
            const artistSingles = albums.items ? albums.items.filter(a => a.album_type === 'single') : [];

            // Store info for playback (top tracks)
            state.playlistDetail.uri = uri;
            state.playlistDetail.name = artist.name;
            state.playlistDetail.image = artist.images && artist.images[0] ? artist.images[0].url : '';
            state.playlistDetail.owner = artist.followers ? `${artist.followers.total.toLocaleString()} follower` : '';
            state.playlistDetail.tracks = topTracks.tracks || [];
            // Store all data for "show all" functionality
            state.playlistDetail.allAlbums = artistAlbums;
            state.playlistDetail.allSingles = artistSingles;
            state.playlistDetail.allPlaylists = relatedPlaylists;

            // Update modal header
            dom.playlistDetailTitle.textContent = 'Artista';
            dom.playlistDetailImg.src = state.playlistDetail.image;
            dom.playlistDetailName.textContent = state.playlistDetail.name;
            dom.playlistDetailMeta.textContent = state.playlistDetail.owner;

            // Render artist page with sections
            renderArtistPage(topTracks.tracks || [], artistAlbums, artistSingles, relatedPlaylists);

        } catch (err) {
            console.error('Error loading artist details:', err);
            dom.playlistTrackList.innerHTML = '<div class="empty-state">Errore nel caricamento</div>';
        }
    }

    function renderArtistPage(topTracks, albums, singles, playlists, showAllType) {
        let html = '';

        // Determine what to show based on showAllType
        const showingAll = !!showAllType;

        if (showingAll) {
            // Show only the selected category in full
            html += '<div class="artist-section">';
            html += '<div class="artist-section-header">' +
                '<span class="artist-section-title artist-back-link">← Indietro</span>' +
                '</div>';
            html += '<div class="artist-grid-full">';

            let items = [];
            if (showAllType === 'album') items = albums;
            else if (showAllType === 'single') items = singles;
            else if (showAllType === 'playlist') items = playlists;

            items.forEach(function (item) {
                const img = item.images && item.images[0] ? item.images[0].url : '';
                const subtitle = item.release_date ? item.release_date.split('-')[0] : (item.owner?.display_name || '');
                html += '<div class="artist-album-card-full" data-uri="' + item.uri + '">' +
                    '<img class="artist-album-img-full" src="' + img + '" alt="">' +
                    '<div class="artist-album-name-full">' + escapeHtml(item.name) + '</div>' +
                    '<div class="artist-album-year-full">' + escapeHtml(subtitle) + '</div>' +
                    '</div>';
            });
            html += '</div></div>';
        } else {
            // Normal view with all sections

            // Top Tracks section
            if (topTracks.length > 0) {
                html += '<div class="artist-section">';
                html += '<div class="artist-section-header"><span class="artist-section-title">Brani popolari</span></div>';
                topTracks.slice(0, 5).forEach(function (track, index) {
                    if (!track) return;
                    const img = track.album?.images?.[0]?.url || state.playlistDetail.image || '';
                    const duration = formatTime(track.duration_ms);
                    html += '<div class="artist-track-item" data-uri="' + track.uri + '" data-index="' + index + '">' +
                        '<span class="artist-track-num">' + (index + 1) + '</span>' +
                        '<img class="artist-track-img" src="' + img + '" alt="">' +
                        '<div class="artist-track-info">' +
                        '<div class="artist-track-name">' + escapeHtml(track.name) + '</div>' +
                        '</div>' +
                        '<span class="artist-track-duration">' + duration + '</span>' +
                        '</div>';
                });
                html += '</div>';
            }

            // Albums section
            if (albums.length > 0) {
                html += '<div class="artist-section">';
                html += '<div class="artist-section-header">' +
                    '<span class="artist-section-title">Album</span>' +
                    (albums.length > 3 ? '<span class="artist-show-all" data-type="album">Mostra tutto (' + albums.length + ')</span>' : '') +
                    '</div>';
                html += '<div class="artist-scroll-container">';
                albums.slice(0, 10).forEach(function (album) {
                    const img = album.images && album.images[0] ? album.images[0].url : '';
                    const year = album.release_date ? album.release_date.split('-')[0] : '';
                    html += '<div class="artist-album-card" data-uri="' + album.uri + '">' +
                        '<img class="artist-album-img" src="' + img + '" alt="">' +
                        '<div class="artist-album-name">' + escapeHtml(album.name) + '</div>' +
                        '<div class="artist-album-year">' + year + '</div>' +
                        '</div>';
                });
                html += '</div></div>';
            }

            // Singles section
            if (singles.length > 0) {
                html += '<div class="artist-section">';
                html += '<div class="artist-section-header">' +
                    '<span class="artist-section-title">Singoli ed EP</span>' +
                    (singles.length > 3 ? '<span class="artist-show-all" data-type="single">Mostra tutto (' + singles.length + ')</span>' : '') +
                    '</div>';
                html += '<div class="artist-scroll-container">';
                singles.slice(0, 10).forEach(function (single) {
                    const img = single.images && single.images[0] ? single.images[0].url : '';
                    const year = single.release_date ? single.release_date.split('-')[0] : '';
                    html += '<div class="artist-album-card" data-uri="' + single.uri + '">' +
                        '<img class="artist-album-img" src="' + img + '" alt="">' +
                        '<div class="artist-album-name">' + escapeHtml(single.name) + '</div>' +
                        '<div class="artist-album-year">' + year + '</div>' +
                        '</div>';
                });
                html += '</div></div>';
            }

            // Related Playlists section
            if (playlists && playlists.length > 0) {
                html += '<div class="artist-section">';
                html += '<div class="artist-section-header">' +
                    '<span class="artist-section-title">Playlist con ' + escapeHtml(state.playlistDetail.name) + '</span>' +
                    (playlists.length > 3 ? '<span class="artist-show-all" data-type="playlist">Mostra tutto</span>' : '') +
                    '</div>';
                html += '<div class="artist-scroll-container">';
                playlists.slice(0, 10).forEach(function (playlist) {
                    if (!playlist) return;
                    const img = playlist.images && playlist.images[0] ? playlist.images[0].url : '';
                    html += '<div class="artist-album-card" data-uri="' + playlist.uri + '">' +
                        '<img class="artist-album-img" src="' + img + '" alt="">' +
                        '<div class="artist-album-name">' + escapeHtml(playlist.name || '') + '</div>' +
                        '<div class="artist-album-year">' + escapeHtml(playlist.owner?.display_name || '') + '</div>' +
                        '</div>';
                });
                html += '</div></div>';
            }
        }

        dom.playlistTrackList.innerHTML = html;

        // Add click handlers for tracks
        dom.playlistTrackList.querySelectorAll('.artist-track-item').forEach(function (el) {
            el.addEventListener('click', function () {
                const trackIndex = parseInt(el.dataset.index);
                playPlaylistFromTrack(trackIndex);
            });
        });

        // Add click handlers for albums/singles/playlists
        dom.playlistTrackList.querySelectorAll('.artist-album-card, .artist-album-card-full').forEach(function (el) {
            el.addEventListener('click', function () {
                dom.playlistDetailModal.classList.remove('active');
                openPlaylistDetail(el.dataset.uri);
            });
        });

        // Add "Show All" handlers
        dom.playlistTrackList.querySelectorAll('.artist-show-all').forEach(function (el) {
            el.addEventListener('click', function () {
                const type = el.dataset.type;
                renderArtistPage(
                    state.playlistDetail.tracks,
                    state.playlistDetail.allAlbums,
                    state.playlistDetail.allSingles,
                    state.playlistDetail.allPlaylists,
                    type
                );
            });
        });

        // Add "Back" handler for show all view
        dom.playlistTrackList.querySelectorAll('.artist-back-link').forEach(function (el) {
            el.addEventListener('click', function () {
                renderArtistPage(
                    state.playlistDetail.tracks,
                    state.playlistDetail.allAlbums,
                    state.playlistDetail.allSingles,
                    state.playlistDetail.allPlaylists,
                    null
                );
            });
        });
    }

    // ============================================
    // PLAYLIST DETAIL
    // ============================================

    async function openPlaylistDetail(uri) {
        const type = uri.includes(':playlist:') ? 'playlist' : 'album';
        const id = uri.split(':')[2];

        // Reset modal header first to prevent showing old data
        dom.playlistDetailTitle.textContent = type === 'playlist' ? 'Playlist' : 'Album';
        dom.playlistDetailImg.src = '';
        dom.playlistDetailName.textContent = 'Caricamento...';
        dom.playlistDetailOwner.textContent = '';

        // Show modal with loading state
        dom.playlistDetailModal.classList.add('active');
        dom.playlistTrackList.innerHTML = '<div class="loading"><div class="spinner"></div></div>';

        // Reset shuffle state
        state.playlistDetail.shuffleEnabled = false;
        dom.playlistShuffleBtn.classList.remove('active');

        try {
            // Fetch playlist/album details
            const endpoint = type === 'playlist' ?
                `/api/spotify/playlists/${id}` :
                `/api/spotify/albums/${id}`;

            const response = await fetch(endpoint);
            if (!response.ok) throw new Error('Failed to fetch details');

            const data = await response.json();

            // Store playlist info
            state.playlistDetail.uri = uri;
            state.playlistDetail.name = data.name;
            state.playlistDetail.image = data.images && data.images[0] ? data.images[0].url : '';
            state.playlistDetail.owner = type === 'playlist' ? (data.owner?.display_name || '') : (data.artists?.[0]?.name || '');

            // Get tracks
            if (type === 'playlist') {
                state.playlistDetail.tracks = data.tracks?.items?.filter(item => item && item.track).map(item => item.track) || [];
            } else {
                state.playlistDetail.tracks = data.tracks?.items || [];
            }

            // Update modal header
            dom.playlistDetailTitle.textContent = type === 'playlist' ? 'Playlist' : 'Album';
            dom.playlistDetailImg.src = state.playlistDetail.image;
            dom.playlistDetailName.textContent = state.playlistDetail.name;
            dom.playlistDetailMeta.textContent = `${state.playlistDetail.owner} • ${state.playlistDetail.tracks.length} brani`;

            // Render track list
            renderPlaylistTracks();

        } catch (err) {
            console.error('Error loading playlist details:', err);
            dom.playlistTrackList.innerHTML = '<div class="empty-state">Errore nel caricamento</div>';
        }
    }

    function renderPlaylistTracks() {
        let html = '';

        state.playlistDetail.tracks.forEach(function (track, index) {
            if (!track) return;

            // Use track's album image, or fall back to the playlist/album cover
            const img = track.album?.images?.[0]?.url || state.playlistDetail.image || '';
            const artist = track.artists?.map(a => a.name).join(', ') || '';
            const duration = formatTime(track.duration_ms);

            html += '<div class="playlist-track-item" data-uri="' + track.uri + '" data-index="' + index + '">' +
                '<span class="playlist-track-num">' + (index + 1) + '</span>' +
                '<img class="playlist-track-img" src="' + img + '" alt="">' +
                '<div class="playlist-track-info">' +
                '<div class="playlist-track-name">' + escapeHtml(track.name) + '</div>' +
                '<div class="playlist-track-artist">' + escapeHtml(artist) + '</div>' +
                '</div>' +
                '<span class="playlist-track-duration">' + duration + '</span>' +
                '</div>';
        });

        dom.playlistTrackList.innerHTML = html;

        // Add click handlers for each track
        dom.playlistTrackList.querySelectorAll('.playlist-track-item').forEach(function (el) {
            el.addEventListener('click', function () {
                const trackUri = el.dataset.uri;
                const trackIndex = parseInt(el.dataset.index);
                playPlaylistFromTrack(trackIndex);
            });
        });
    }

    async function playPlaylistFromTrack(startIndex) {
        const shuffle = state.playlistDetail.shuffleEnabled;
        const uri = state.playlistDetail.uri;

        // Close the modal
        dom.playlistDetailModal.classList.remove('active');

        // If Sonos device, we need to handle differently
        if (state.currentDevice && state.currentDevice.type === 'sonos') {
            // For Sonos, we need to add all tracks to queue starting from the selected one
            const tracks = state.playlistDetail.tracks.slice(startIndex);

            if (shuffle) {
                // Shuffle the tracks array
                for (let i = tracks.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1));
                    [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
                }
            }

            const trackUris = tracks.map(t => t.uri);

            try {
                const response = await fetch('/api/sonos/play-tracks', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        roomName: state.currentDevice.id,
                        trackUris: trackUris
                    })
                });

                if (!response.ok) throw new Error('Failed to play on Sonos');
                showToast('Riproduzione avviata', 'success');
            } catch (err) {
                console.error('Error playing tracks:', err);
                showToast('Errore riproduzione', 'error');
            }
        } else {
            // For Spotify Connect devices, use context_uri with offset
            playContent(null, uri, { position: startIndex, shuffle: shuffle });
        }
    }

    async function playPlaylistAll(shuffle) {
        state.playlistDetail.shuffleEnabled = shuffle;
        await playPlaylistFromTrack(0);
    }

    // ============================================
    // CONTEXT MENU
    // ============================================

    function showContextMenu(e, trackData) {
        state.contextTrack = trackData;

        const menu = dom.contextMenu;
        menu.classList.add('active');

        let x = e.clientX || e.touches[0].clientX;
        let y = e.clientY || e.touches[0].clientY;

        const menuWidth = 220;
        const menuHeight = 200;

        if (x + menuWidth > window.innerWidth) x = window.innerWidth - menuWidth - 10;
        if (y + menuHeight > window.innerHeight) y = window.innerHeight - menuHeight - 10;

        menu.style.left = x + 'px';
        menu.style.top = y + 'px';
    }

    function hideContextMenu() {
        dom.contextMenu.classList.remove('active');
    }

    async function handleContextAction(action) {
        if (!state.contextTrack) return;

        hideContextMenu();

        switch (action) {
            case 'play':
                playContent(state.contextTrack.uri, null);
                break;
            case 'queue':
                await addToQueue(state.contextTrack.uri);
                break;
            case 'addToPlaylist':
                showPlaylistModal();
                break;
            case 'like':
                await likeTrackFromContext(state.contextTrack.uri);
                break;
        }
    }

    async function addToQueue(uri) {
        const result = await api('/api/spotify/me/player/queue?uri=' + encodeURIComponent(uri), { method: 'POST' });
        showToast(result ? 'Aggiunto alla coda' : 'Errore', result ? 'success' : 'error');
    }

    async function likeTrackFromContext(uri) {
        const trackId = uri.split(':')[2];
        const result = await api('/api/spotify/me/tracks?ids=' + trackId, { method: 'PUT' });
        showToast(result ? 'Aggiunto ai preferiti ❤️' : 'Errore', result ? 'success' : 'error');
    }

    // ============================================
    // ADD TO PLAYLIST MODAL
    // ============================================

    async function loadUserPlaylists() {
        const data = await api('/api/spotify/me/playlists?limit=50');
        state.userPlaylists = data && data.items ? data.items.filter(Boolean) : [];
    }

    function showPlaylistModal() {
        dom.playlistModal.classList.add('active');
        renderPlaylistSelectList();
    }

    function hidePlaylistModal() {
        dom.playlistModal.classList.remove('active');
        dom.playlistSearchInput.value = '';
    }

    function renderPlaylistSelectList() {
        const searchQuery = dom.playlistSearchInput.value.toLowerCase();
        let html = '';

        state.userPlaylists.forEach(function (p) {
            if (!p) return;
            if (searchQuery && !p.name.toLowerCase().includes(searchQuery)) return;

            const pImg = p.images && p.images[0] ? p.images[0].url : '';
            html += '<div class="playlist-select-item" data-id="' + p.id + '">' +
                '<img class="playlist-select-img" src="' + pImg + '" alt="">' +
                '<span class="playlist-select-name">' + escapeHtml(p.name) + '</span></div>';
        });

        dom.playlistSelectList.innerHTML = html;

        dom.playlistSelectList.querySelectorAll('.playlist-select-item').forEach(function (el) {
            el.addEventListener('click', function () {
                addTrackToPlaylist(el.dataset.id);
            });
        });
    }

    async function addTrackToPlaylist(playlistId) {
        if (!state.contextTrack) return;

        const uri = state.contextTrack.uri;
        const result = await api('/api/spotify/playlists/' + playlistId + '/tracks', {
            method: 'POST',
            body: JSON.stringify({ uris: [uri] })
        });

        hidePlaylistModal();
        showToast(result ? 'Aggiunto alla playlist ✓' : 'Errore', result ? 'success' : 'error');
    }

    function addCurrentTrackToPlaylist() {
        if (!state.playback.track) {
            showToast('Nessun brano in riproduzione', 'error');
            return;
        }

        // Extract clean Spotify URI (removes x-sonos-spotify prefix if present)
        var cleanUri = extractSpotifyUri(state.playback.track.uri);
        if (!cleanUri) {
            showToast('Nessun brano Spotify in riproduzione', 'error');
            return;
        }

        state.contextTrack = {
            uri: cleanUri,
            name: state.playback.track.name,
            artists: state.playback.track.artists ? state.playback.track.artists.map(function (a) { return a.name; }).join(', ') : ''
        };

        showPlaylistModal();
    }

    // ============================================
    // PLAY CONTENT
    // ============================================

    async function playContent(uri, contextUri) {
        if (!state.currentDevice) {
            showToast('Seleziona un dispositivo', 'error');
            return;
        }

        const type = state.currentDevice.type;
        const deviceId = type === 'sonos' ? state.currentDevice.name : state.currentDevice.id;

        await api('/api/play', {
            method: 'POST',
            body: JSON.stringify({
                deviceType: type,
                deviceId: deviceId,
                uri: uri,
                context_uri: contextUri
            })
        });

        showToast('Riproduzione avviata', 'success');
        switchTab('playing');
        setTimeout(pollPlaybackState, 500);
    }

    // ============================================
    // TABS
    // ============================================

    function switchTab(tabId) {
        dom.navTabs.forEach(function (tab) {
            tab.classList.toggle('active', tab.dataset.tab === tabId);
        });

        dom.tabContents.forEach(function (content) {
            content.classList.toggle('active', content.id === 'tab-' + tabId);
        });

        // Load home content on first view
        if (tabId === 'home' && !state.home.loaded) {
            loadHomeContent();
        }

        hideKeyboard();
    }

    // ============================================
    // EVENT LISTENERS
    // ============================================

    function initEventListeners() {
        // Device
        dom.deviceSelector.addEventListener('click', showDeviceModal);
        dom.modalClose.addEventListener('click', hideDeviceModal);
        dom.deviceModal.addEventListener('click', function (e) {
            if (e.target === dom.deviceModal) hideDeviceModal();
        });

        // Playback
        dom.playBtn.addEventListener('click', togglePlay);
        dom.nextBtn.addEventListener('click', nextTrack);
        dom.prevBtn.addEventListener('click', prevTrack);
        dom.shuffleBtn.addEventListener('click', toggleShuffle);
        dom.repeatBtn.addEventListener('click', toggleRepeat);
        dom.likeBtn.addEventListener('click', toggleLike);
        dom.addToPlaylistBtn.addEventListener('click', addCurrentTrackToPlaylist);

        // Search
        dom.searchInput.addEventListener('input', function (e) {
            debounceSearch(e.target.value);
        });

        dom.searchInput.addEventListener('focus', function () {
            // On touch devices, show keyboard
            if ('ontouchstart' in window) {
                showKeyboard(dom.searchInput);
            }
        });

        dom.keyboardBtn.addEventListener('click', function () {
            showKeyboard(dom.searchInput);
        });

        // Search filters
        dom.searchFilters.addEventListener('click', function (e) {
            const btn = e.target.closest('.filter-tab');
            if (!btn) return;

            dom.searchFilters.querySelectorAll('.filter-tab').forEach(function (t) {
                t.classList.remove('active');
            });
            btn.classList.add('active');

            state.searchFilter = btn.dataset.filter;
            renderSearchResults();
        });

        // Library filters
        dom.libraryFilters.addEventListener('click', function (e) {
            const btn = e.target.closest('.filter-tab');
            if (!btn) return;

            dom.libraryFilters.querySelectorAll('.filter-tab').forEach(function (t) {
                t.classList.remove('active');
            });
            btn.classList.add('active');

            state.libraryFilter = btn.dataset.filter;
            renderLibrary();
        });

        // Library search
        if (dom.librarySearchInput) {
            dom.librarySearchInput.addEventListener('input', renderLibrary);
            dom.librarySearchInput.addEventListener('focus', function () {
                if ('ontouchstart' in window) {
                    showKeyboard(dom.librarySearchInput);
                }
            });
        }

        if (dom.libraryKeyboardBtn) {
            dom.libraryKeyboardBtn.addEventListener('click', function () {
                showKeyboard(dom.librarySearchInput);
            });
        }

        // Playlist modal
        dom.playlistModalClose.addEventListener('click', hidePlaylistModal);
        dom.playlistModal.addEventListener('click', function (e) {
            if (e.target === dom.playlistModal) hidePlaylistModal();
        });
        dom.playlistSearchInput.addEventListener('input', renderPlaylistSelectList);

        // Playlist Detail modal
        if (dom.playlistDetailModal) {
            dom.playlistDetailClose.addEventListener('click', function () {
                dom.playlistDetailModal.classList.remove('active');
            });
            dom.playlistDetailBack.addEventListener('click', function () {
                dom.playlistDetailModal.classList.remove('active');
            });
            dom.playlistDetailModal.addEventListener('click', function (e) {
                if (e.target === dom.playlistDetailModal) {
                    dom.playlistDetailModal.classList.remove('active');
                }
            });
            dom.playlistShuffleBtn.addEventListener('click', function () {
                state.playlistDetail.shuffleEnabled = !state.playlistDetail.shuffleEnabled;
                dom.playlistShuffleBtn.classList.toggle('active', state.playlistDetail.shuffleEnabled);
            });
            dom.playlistPlayAllBtn.addEventListener('click', function () {
                playPlaylistAll(state.playlistDetail.shuffleEnabled);
            });
        }
        dom.contextMenu.addEventListener('click', function (e) {
            const item = e.target.closest('.context-item');
            if (item) handleContextAction(item.dataset.action);
        });
        // Home content click delegation
        dom.homeContent.addEventListener('click', function (e) {
            const card = e.target.closest('.home-card');
            if (!card) return;

            const uri = card.dataset.uri;
            if (!uri) return;

            if (uri.startsWith('spotify:playlist:') || uri.startsWith('spotify:album:')) {
                openPlaylistDetail(uri);
            } else if (uri.startsWith('spotify:artist:')) {
                openArtistDetail(uri);
            } else if (uri.startsWith('spotify:track:')) {
                // Check if it's a playback click (if we implement direct play for tracks)
                playContent(uri);
            }
        });

        // Search Results interaction
        dom.searchResults.addEventListener('click', function (e) {
            const item = e.target.closest('[data-uri]');
            if (!item) return;
            const uri = item.dataset.uri;
            if (!uri) return;

            if (uri.startsWith('spotify:track:')) {
                playContent(uri);
            } else if (uri.startsWith('spotify:playlist:') || uri.startsWith('spotify:album:')) {
                openPlaylistDetail(uri);
            } else if (uri.startsWith('spotify:artist:')) {
                openArtistDetail(uri);
            }
        });

        // Library interaction
        dom.libraryList.addEventListener('click', function (e) {
            const item = e.target.closest('.library-item');
            if (!item) return;
            const uri = item.dataset.uri;
            if (!uri) return;

            if (uri === 'spotify:collection:tracks' || uri.startsWith('spotify:playlist:') || uri.startsWith('spotify:album:')) {
                openPlaylistDetail(uri);
            } else if (uri.startsWith('spotify:artist:')) {
                openArtistDetail(uri);
            }
        });

        // Playlist/Album/Artist track selection
        dom.playlistTrackList.addEventListener('click', function (e) {
            const item = e.target.closest('.playlist-track-item, .artist-track-item');
            if (!item) return;

            // Check for explicit index (playlist/album/artist context)
            if (item.dataset.index !== undefined) {
                playPlaylistFromTrack(parseInt(item.dataset.index));
            }
        });

        document.addEventListener('click', function (e) {
            if (!e.target.closest('.context-menu') && !e.target.closest('.track-menu-btn')) {
                hideContextMenu();
            }
        });

        // Keyboard
        dom.keyboard.addEventListener('click', function (e) {
            const key = e.target.closest('.key');
            if (key) handleKeyPress(key.dataset.key);
        });

        // Tabs
        dom.navTabs.forEach(function (tab) {
            tab.addEventListener('click', function () {
                switchTab(tab.dataset.tab);
            });
        });

        // Keyboard shortcuts
        document.addEventListener('keydown', function (e) {
            if (e.target.tagName === 'INPUT') return;

            if (e.code === 'Space') {
                e.preventDefault();
                togglePlay();
            } else if (e.code === 'ArrowRight') {
                nextTrack();
            } else if (e.code === 'ArrowLeft') {
                prevTrack();
            }
        });
    }

    // ============================================
    // INIT
    // ============================================

    function init() {
        cacheDom();
        initEventListeners();
        initProgressSlider();
        initVolumeSlider();
        checkAuth();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();

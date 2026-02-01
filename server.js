require('dotenv').config();
const express = require('express');
const path = require('path');
const fetch = require('node-fetch');
const sonosService = require('./lib/sonos-service');

// Minimal logging - set DEBUG=true in .env for verbose output
const DEBUG = process.env.DEBUG === 'true';
const log = (...args) => { if (DEBUG) console.log(...args); };

const app = express();
const PORT = process.env.PORT || 3000;

// Configuration
const CONFIG = {
    spotify: {
        clientId: process.env.SPOTIFY_CLIENT_ID,
        clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
        redirectUri: process.env.REDIRECT_URI || `http://127.0.0.1:${PORT}/callback`,
        scopes: [
            'user-read-playback-state',
            'user-modify-playback-state',
            'user-read-currently-playing',
            'playlist-read-private',
            'playlist-read-collaborative',
            'playlist-modify-public',
            'playlist-modify-private',
            'user-library-read',
            'user-library-modify',
            'user-follow-read',
            'user-read-recently-played',
            'user-top-read',
            'streaming'
        ].join(' ')
    }
};

// Token storage
let spotifyTokens = {
    access_token: null,
    refresh_token: null,
    expires_at: null
};

// Track metadata cache to reduce API calls (key: trackId, value: {data, timestamp})
const trackMetadataCache = new Map();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

function getCachedTrack(trackId) {
    const cached = trackMetadataCache.get(trackId);
    if (cached && (Date.now() - cached.timestamp) < CACHE_TTL) {
        return cached.data;
    }
    return null;
}

function setCachedTrack(trackId, data) {
    // Limit cache size to prevent memory issues
    if (trackMetadataCache.size > 100) {
        const firstKey = trackMetadataCache.keys().next().value;
        trackMetadataCache.delete(firstKey);
    }
    trackMetadataCache.set(trackId, { data, timestamp: Date.now() });
}

// Middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Minimal logging - only errors are logged (see error handlers below)
// Uncomment the following for debugging:
// app.use((req, res, next) => { log(`${req.method} ${req.url}`); next(); });

// ============================================
// SPOTIFY AUTH
// ============================================

app.get('/login', (req, res) => {
    const params = new URLSearchParams({
        client_id: CONFIG.spotify.clientId,
        response_type: 'code',
        redirect_uri: CONFIG.spotify.redirectUri,
        scope: CONFIG.spotify.scopes,
        show_dialog: 'false'
    });
    res.redirect(`https://accounts.spotify.com/authorize?${params}`);
});

app.get('/callback', async (req, res) => {
    const { code, error } = req.query;

    if (error) {
        console.error('Spotify auth error:', error);
        return res.redirect('/?error=' + error);
    }

    if (!code) {
        return res.redirect('/?error=no_code');
    }

    try {
        const response = await fetch('https://accounts.spotify.com/api/token', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Authorization': 'Basic ' + Buffer.from(
                    CONFIG.spotify.clientId + ':' + CONFIG.spotify.clientSecret
                ).toString('base64')
            },
            body: new URLSearchParams({
                grant_type: 'authorization_code',
                code: code,
                redirect_uri: CONFIG.spotify.redirectUri
            })
        });

        const data = await response.json();

        if (data.error) {
            console.error('Token error:', data);
            return res.redirect('/?error=' + data.error);
        }

        spotifyTokens.access_token = data.access_token;
        spotifyTokens.refresh_token = data.refresh_token;
        spotifyTokens.expires_at = Date.now() + (data.expires_in * 1000);

        log('✅ Spotify authenticated successfully');
        res.redirect('/');

    } catch (err) {
        console.error('Token exchange error:', err);
        res.redirect('/?error=token_exchange_failed');
    }
});

async function refreshSpotifyToken() {
    if (!spotifyTokens.refresh_token) return false;

    try {
        const response = await fetch('https://accounts.spotify.com/api/token', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Authorization': 'Basic ' + Buffer.from(
                    CONFIG.spotify.clientId + ':' + CONFIG.spotify.clientSecret
                ).toString('base64')
            },
            body: new URLSearchParams({
                grant_type: 'refresh_token',
                refresh_token: spotifyTokens.refresh_token
            })
        });

        const data = await response.json();

        if (data.access_token) {
            spotifyTokens.access_token = data.access_token;
            spotifyTokens.expires_at = Date.now() + (data.expires_in * 1000);
            if (data.refresh_token) {
                spotifyTokens.refresh_token = data.refresh_token;
            }
            log('✅ Spotify token refreshed');
            return true;
        }
    } catch (err) {
        console.error('Token refresh error:', err);
    }
    return false;
}

// ============================================
// API: AUTH STATUS
// ============================================

app.get('/api/auth/status', (req, res) => {
    res.json({
        authenticated: !!spotifyTokens.access_token,
        expires_at: spotifyTokens.expires_at
    });
});

app.get('/api/auth/logout', (req, res) => {
    spotifyTokens = { access_token: null, refresh_token: null, expires_at: null };
    res.json({ success: true });
});

// ============================================
// API: SPOTIFY PROXY (for search, playlists, etc.)
// ============================================

app.use('/api/spotify', async (req, res) => {
    // Auto-refresh token if needed
    if (spotifyTokens.expires_at && Date.now() > spotifyTokens.expires_at - 60000) {
        await refreshSpotifyToken();
    }

    if (!spotifyTokens.access_token) {
        return res.status(401).json({ error: 'Not authenticated' });
    }

    const spotifyUrl = 'https://api.spotify.com/v1' + req.url;

    try {
        const options = {
            method: req.method,
            headers: {
                'Authorization': `Bearer ${spotifyTokens.access_token}`,
                'Content-Type': 'application/json'
            }
        };

        if (req.method !== 'GET' && req.body && Object.keys(req.body).length > 0) {
            options.body = JSON.stringify(req.body);
        }

        log(`${new Date().toISOString()} ${req.method} ${spotifyUrl}`);

        const response = await fetch(spotifyUrl, options);

        // Handle empty responses (204, or 200 with no content)
        if (response.status === 204 || response.status === 200) {
            const text = await response.text();
            if (!text || text.trim() === '') {
                return res.status(response.status).json({ success: true });
            }
            // Has content, parse it
            try {
                const data = JSON.parse(text);
                return res.json(data);
            } catch (parseErr) {
                // Not JSON, return as text
                return res.status(response.status).send(text);
            }
        }

        if (!response.ok) {
            const errorText = await response.text();
            console.error(`Spotify API error: ${response.status} - ${errorText}`);
            return res.status(response.status).send(errorText);
        }

        const data = await response.json();
        res.json(data);

    } catch (err) {
        console.error('Spotify API proxy error:', err);
        res.status(500).json({ error: 'Spotify API request failed' });
    }
});

// ============================================
// API: SONOS (Native integration via @svrooij/sonos)
// ============================================

// Get all Sonos zones/rooms
app.get('/api/sonos/zones', async (req, res) => {
    try {
        const zones = await sonosService.getZones();
        res.json(zones);
    } catch (err) {
        console.error('Sonos zones error:', err.message);
        res.status(503).json({
            error: 'Sonos not available',
            message: err.message
        });
    }
});

// Get state of a specific room
app.get('/api/sonos/:room/state', async (req, res) => {
    try {
        const state = await sonosService.getState(req.params.room);
        res.json(state);
    } catch (err) {
        console.error(`Sonos state error for ${req.params.room}:`, err.message);
        res.status(503).json({ error: 'Failed to get Sonos state', message: err.message });
    }
});

// Play
app.post('/api/sonos/:room/play', async (req, res) => {
    try {
        const result = await sonosService.play(req.params.room);
        res.json(result);
    } catch (err) {
        console.error('Sonos play error:', err.message);
        res.status(503).json({ error: 'Failed to play' });
    }
});

// Pause
app.post('/api/sonos/:room/pause', async (req, res) => {
    try {
        const result = await sonosService.pause(req.params.room);
        res.json(result);
    } catch (err) {
        console.error('Sonos pause error:', err.message);
        res.status(503).json({ error: 'Failed to pause' });
    }
});

// Next track
app.post('/api/sonos/:room/next', async (req, res) => {
    try {
        const result = await sonosService.next(req.params.room);
        res.json(result);
    } catch (err) {
        console.error('Sonos next error:', err.message);
        res.status(503).json({ error: 'Failed to skip' });
    }
});

// Previous track
app.post('/api/sonos/:room/previous', async (req, res) => {
    try {
        const result = await sonosService.previous(req.params.room);
        res.json(result);
    } catch (err) {
        console.error('Sonos previous error:', err.message);
        res.status(503).json({ error: 'Failed to go back' });
    }
});

// Set volume
app.post('/api/sonos/:room/volume/:level', async (req, res) => {
    try {
        const level = parseInt(req.params.level, 10);

        if (isNaN(level) || level < 0 || level > 100) {
            return res.status(400).json({ error: 'Volume must be 0-100' });
        }

        const result = await sonosService.setVolume(req.params.room, level);
        res.json(result);
    } catch (err) {
        console.error('Sonos volume error:', err.message);
        res.status(503).json({ error: 'Failed to set volume' });
    }
});

// Shuffle on/off
app.post('/api/sonos/:room/shuffle/:state', async (req, res) => {
    try {
        const state = req.params.state === 'on' ? 'on' : 'off';
        const result = await sonosService.setShuffle(req.params.room, state);
        res.json(result);
    } catch (err) {
        console.error('Sonos shuffle error:', err.message);
        res.status(503).json({ error: 'Failed to set shuffle' });
    }
});

// Repeat mode
app.post('/api/sonos/:room/repeat/:mode', async (req, res) => {
    try {
        const result = await sonosService.setRepeat(req.params.room, req.params.mode);
        res.json(result);
    } catch (err) {
        console.error('Sonos repeat error:', err.message);
        res.status(503).json({ error: 'Failed to set repeat' });
    }
});

// Seek to position
app.post('/api/sonos/:room/seek/:seconds', async (req, res) => {
    try {
        const seconds = parseInt(req.params.seconds, 10);
        const result = await sonosService.seek(req.params.room, seconds);
        res.json(result);
    } catch (err) {
        console.error('Sonos seek error:', err.message);
        res.status(503).json({ error: 'Failed to seek' });
    }
});

// Play Spotify track/album/playlist NOW
app.post('/api/sonos/:room/spotify/now/:uri', async (req, res) => {
    try {
        const result = await sonosService.playSpotify(req.params.room, req.params.uri);
        res.json(result);
    } catch (err) {
        console.error('Sonos spotify play error:', err.message);
        res.status(503).json({ error: 'Failed to play Spotify content' });
    }
});

// Add Spotify track to queue
app.post('/api/sonos/:room/spotify/queue/:uri', async (req, res) => {
    try {
        const result = await sonosService.queueSpotify(req.params.room, req.params.uri);
        res.json(result);
    } catch (err) {
        console.error('Sonos spotify queue error:', err.message);
        res.status(503).json({ error: 'Failed to queue Spotify content' });
    }
});

// Play multiple Spotify tracks on Sonos (for playlist/album playback)
app.post('/api/sonos/play-tracks', async (req, res) => {
    try {
        const { roomName, trackUris } = req.body;

        if (!roomName || !trackUris || !Array.isArray(trackUris) || trackUris.length === 0) {
            return res.status(400).json({ error: 'roomName and trackUris array required' });
        }

        const result = await sonosService.playSpotifyTracks(roomName, trackUris);
        res.json(result);
    } catch (err) {
        console.error('Sonos play-tracks error:', err.message);
        res.status(503).json({ error: 'Failed to play tracks on Sonos' });
    }
});

// ============================================
// API: UNIFIED DEVICES (Spotify + Sonos combined)
// ============================================

app.get('/api/devices', async (req, res) => {
    const devices = [];

    // Get Sonos zones
    try {
        const zones = await sonosService.getZones();

        for (const zone of zones) {
            const coordinator = zone.coordinator;
            devices.push({
                id: coordinator.uuid,
                name: coordinator.roomName,
                type: 'sonos',
                model: coordinator.model || 'Sonos',
                is_active: coordinator.state?.playbackState === 'PLAYING',
                volume: coordinator.state?.volume || 0,
                is_restricted: false  // Sonos through our API is NOT restricted!
            });
        }
    } catch (err) {
        console.error('Failed to get Sonos devices:', err.message);
    }

    // Get Spotify devices (non-restricted only, excludes Sonos)
    if (spotifyTokens.access_token) {
        try {
            const spotifyResponse = await fetch('https://api.spotify.com/v1/me/player/devices', {
                headers: {
                    'Authorization': `Bearer ${spotifyTokens.access_token}`
                }
            });

            if (spotifyResponse.ok) {
                const spotifyData = await spotifyResponse.json();

                for (const device of spotifyData.devices) {
                    // Skip restricted devices (they won't work anyway)
                    if (device.is_restricted) continue;

                    // Skip if it looks like a Sonos (we already have those)
                    // Sonos devices via Spotify API have null ID and is_restricted=true
                    if (!device.id) continue;

                    devices.push({
                        id: device.id,
                        name: device.name,
                        type: 'spotify',
                        model: device.type,
                        is_active: device.is_active,
                        volume: device.volume_percent,
                        is_restricted: false
                    });
                }
            }
        } catch (err) {
            console.error('Failed to get Spotify devices:', err.message);
        }
    }

    res.json({ devices });
});

// ============================================
// API: UNIFIED PLAYBACK STATE
// ============================================

app.get('/api/playback/:deviceType/:deviceId', async (req, res) => {
    const { deviceType, deviceId } = req.params;

    if (deviceType === 'sonos') {
        try {
            const room = decodeURIComponent(deviceId);
            const state = await sonosService.getState(room);

            let item = null;

            if (state.currentTrack) {
                const trackUri = state.currentTrack.uri || '';
                let title = state.currentTrack.title || 'Unknown';
                let artist = state.currentTrack.artist || 'Unknown';
                let album = state.currentTrack.album || '';
                let albumArt = state.currentTrack.albumArtUri || null;
                let duration = (state.currentTrack.duration || 0) * 1000;
                let trackId = null;

                // If track is from Spotify and we have Unknown metadata, try to fetch from Spotify API
                if (trackUri.includes('spotify:track:') &&
                    (title === 'Unknown' || title === 'Loading...' || !title)) {

                    // Extract track ID from URI (e.g., spotify:track:1234abc or x-sonos-spotify:spotify:track:1234abc)
                    const match = trackUri.match(/spotify:track:([a-zA-Z0-9]+)/);
                    if (match && match[1] && spotifyTokens.access_token) {
                        trackId = match[1];

                        // Check cache first
                        const cachedData = getCachedTrack(trackId);
                        if (cachedData) {
                            title = cachedData.name || title;
                            artist = cachedData.artist || artist;
                            album = cachedData.album || album;
                            albumArt = cachedData.albumArt || albumArt;
                            duration = cachedData.duration || duration;
                        } else {
                            // Fetch from Spotify API
                            try {
                                log('🎵 Fetching Spotify track metadata for:', trackId);
                                const response = await fetch(`https://api.spotify.com/v1/tracks/${trackId}`, {
                                    headers: {
                                        'Authorization': `Bearer ${spotifyTokens.access_token}`
                                    }
                                });

                                if (response.ok) {
                                    const trackData = await response.json();
                                    title = trackData.name || title;
                                    artist = trackData.artists?.map(a => a.name).join(', ') || artist;
                                    album = trackData.album?.name || album;
                                    albumArt = trackData.album?.images?.[0]?.url || albumArt;
                                    duration = trackData.duration_ms || duration;

                                    // Cache the result
                                    setCachedTrack(trackId, { name: title, artist, album, albumArt, duration });
                                    log('✅ Cached Spotify metadata:', title, '-', artist);
                                }
                            } catch (spotifyErr) {
                                console.error('Failed to fetch Spotify track metadata:', spotifyErr.message);
                            }
                        }
                    }
                }

                // Also extract track ID for like functionality
                if (!trackId && trackUri.includes('spotify:track:')) {
                    const match = trackUri.match(/spotify:track:([a-zA-Z0-9]+)/);
                    if (match) trackId = match[1];
                }

                item = {
                    id: trackId,
                    name: title,
                    artists: [{ name: artist }],
                    album: {
                        name: album,
                        images: albumArt ? [{ url: albumArt }] : []
                    },
                    duration_ms: duration,
                    uri: trackUri
                };
            }

            // Normalize to our format
            res.json({
                device: {
                    id: deviceId,
                    name: room,
                    type: 'sonos',
                    volume: state.volume || 0
                },
                is_playing: state.playbackState === 'PLAYING',
                shuffle_state: state.playMode?.shuffle || false,
                repeat_state: state.playMode?.repeat === 'one' ? 'track' :
                    state.playMode?.repeat === 'all' ? 'context' : 'off',
                progress_ms: (state.elapsedTime || 0) * 1000,
                item: item
            });

        } catch (err) {
            console.error('Sonos playback state error:', err.message);
            res.status(503).json({ error: 'Failed to get playback state' });
        }

    } else if (deviceType === 'spotify') {
        if (!spotifyTokens.access_token) {
            return res.status(401).json({ error: 'Not authenticated' });
        }

        try {
            const response = await fetch('https://api.spotify.com/v1/me/player', {
                headers: {
                    'Authorization': `Bearer ${spotifyTokens.access_token}`
                }
            });

            if (response.status === 204) {
                return res.json({ is_playing: false, item: null });
            }

            if (!response.ok) {
                return res.status(response.status).json({ error: 'Spotify API error' });
            }

            const data = await response.json();
            res.json(data);

        } catch (err) {
            console.error('Spotify playback state error:', err.message);
            res.status(500).json({ error: 'Failed to get playback state' });
        }

    } else {
        res.status(400).json({ error: 'Invalid device type' });
    }
});

// ============================================
// API: UNIFIED PLAY CONTENT
// ============================================

app.post('/api/play', async (req, res) => {
    const { deviceType, deviceId, uri, context_uri } = req.body;

    if (deviceType === 'sonos') {
        try {
            const spotifyUri = uri || context_uri;

            if (!spotifyUri) {
                // Just resume playback
                const result = await sonosService.play(deviceId);
                return res.json(result);
            }

            // Special handling for Liked Songs (spotify:collection:tracks)
            if (spotifyUri === 'spotify:collection:tracks') {
                log('❤️ Fetching Liked Songs from Spotify API...');

                if (!spotifyTokens.access_token) {
                    return res.status(401).json({ error: 'Not authenticated with Spotify' });
                }

                // Fetch liked songs from Spotify
                const likedResponse = await fetch('https://api.spotify.com/v1/me/tracks?limit=50', {
                    headers: {
                        'Authorization': `Bearer ${spotifyTokens.access_token}`
                    }
                });

                if (!likedResponse.ok) {
                    throw new Error('Failed to fetch liked songs from Spotify');
                }

                const likedData = await likedResponse.json();

                if (!likedData.items || likedData.items.length === 0) {
                    return res.status(400).json({ error: 'No liked songs found' });
                }

                // Get the track URIs
                const trackUris = likedData.items.map(item => item.track.uri);
                log(`📚 Found ${trackUris.length} liked songs, adding to queue...`);

                // Play the first track and queue the rest
                const result = await sonosService.playSpotifyTracks(deviceId, trackUris);
                return res.json(result);
            }

            // Play specific Spotify content
            const result = await sonosService.playSpotify(deviceId, spotifyUri);
            res.json(result);

        } catch (err) {
            console.error('Sonos play error:', err.message);
            res.status(503).json({ error: 'Failed to play on Sonos' });
        }

    } else if (deviceType === 'spotify') {
        if (!spotifyTokens.access_token) {
            return res.status(401).json({ error: 'Not authenticated' });
        }

        try {
            const body = {};
            if (uri) body.uris = [uri];
            if (context_uri) body.context_uri = context_uri;

            let url = 'https://api.spotify.com/v1/me/player/play';
            if (deviceId) url += `?device_id=${deviceId}`;

            const response = await fetch(url, {
                method: 'PUT',
                headers: {
                    'Authorization': `Bearer ${spotifyTokens.access_token}`,
                    'Content-Type': 'application/json'
                },
                body: Object.keys(body).length > 0 ? JSON.stringify(body) : undefined
            });

            if (response.status === 204) {
                return res.json({ success: true });
            }

            if (!response.ok) {
                const error = await response.text();
                return res.status(response.status).send(error);
            }

            res.json({ success: true });

        } catch (err) {
            console.error('Spotify play error:', err.message);
            res.status(500).json({ error: 'Failed to play on Spotify device' });
        }

    } else {
        res.status(400).json({ error: 'Invalid device type' });
    }
});

// ============================================
// HEALTH CHECK
// ============================================

app.get('/api/health', async (req, res) => {
    const health = {
        server: 'ok',
        spotify: !!spotifyTokens.access_token ? 'authenticated' : 'not_authenticated',
        sonos: sonosService.isReady() ? 'connected' : 'discovering'
    };

    if (sonosService.isReady()) {
        health.sonos_devices = sonosService.getDeviceCount();
    }

    res.json(health);
});

// ============================================
// START SERVER
// ============================================

async function startServer() {
    // Initialize Sonos first
    await sonosService.initialize();

    app.listen(PORT, () => {
        console.log(`
╔════════════════════════════════════════════════════════════════╗
║   Sonify v1.1                               ║
║   Server: http://127.0.0.1:${PORT}                                ║
║   Sonos: ${sonosService.isReady() ? '✅ ' + sonosService.getDeviceCount() + ' device(s)' : '⏳ Discovering...'}                                       ║
╚════════════════════════════════════════════════════════════════╝
        `);
    });
}

// Graceful shutdown
process.on('SIGINT', async () => {
    log('\n🛑 Shutting down...');
    await sonosService.shutdown();
    process.exit(0);
});

process.on('SIGTERM', async () => {
    log('\n🛑 Shutting down...');
    await sonosService.shutdown();
    process.exit(0);
});

// Start the server
startServer().catch(err => {
    console.error('Failed to start server:', err);
    process.exit(1);
});

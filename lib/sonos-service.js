'use strict';

const { SonosManager } = require('@svrooij/sonos');

// Set to true for verbose logging
const DEBUG = process.env.DEBUG === 'true';
const log = (...args) => { if (DEBUG) log(...args); };

/**
 * SonosService - Modern Sonos control using @svrooij/sonos
 * Replaces the need for external node-sonos-http-api server
 */
class SonosService {
    constructor() {
        this.manager = new SonosManager();
        this.devices = new Map();
        this.zones = [];
        this.initialized = false;
        this.discoveryTimeout = 10000; // 10 seconds for discovery
    }

    /**
     * Initialize the Sonos service and discover devices
     */
    async initialize() {
        if (this.initialized) {
            return true;
        }

        log('🔍 Discovering Sonos devices...');

        try {
            // Initialize the manager - this triggers device discovery
            await this.manager.InitializeWithDiscovery(this.discoveryTimeout / 1000);

            // Wait a moment for all devices to be found
            await new Promise(resolve => setTimeout(resolve, 2000));

            this._updateDeviceCache();

            // Subscribe to new devices
            this.manager.OnNewDevice((device) => {
                log(`📻 New Sonos device found: ${device.Name}`);
                this._updateDeviceCache();
            });

            this.initialized = true;
            log(`✅ Sonos initialized. Found ${this.devices.size / 2} device(s)`);

            return true;

        } catch (err) {
            console.error('❌ Failed to initialize Sonos:', err.message);
            // Don't fail completely - allow the server to start anyway
            this.initialized = true;
            return false;
        }
    }

    /**
     * Update internal cache of devices/zones
     */
    _updateDeviceCache() {
        this.devices.clear();
        this.zones = [];

        const allDevices = this.manager.Devices;

        if (!allDevices || allDevices.length === 0) {
            log('⚠️ No Sonos devices found on the network');
            return;
        }

        // Group devices by zone (coordinator)
        const zoneMap = new Map();

        for (const device of allDevices) {
            // Store device by room name (case-insensitive lookup)
            this.devices.set(device.Name.toLowerCase(), device);
            this.devices.set(device.Uuid, device);

            // Create zone structure similar to node-sonos-http-api
            const coordinator = device.Coordinator;
            const coordinatorUuid = coordinator?.Uuid || device.Uuid;

            if (!zoneMap.has(coordinatorUuid)) {
                zoneMap.set(coordinatorUuid, {
                    coordinator: null,
                    members: []
                });
            }

            const zone = zoneMap.get(coordinatorUuid);

            if (device.Uuid === coordinatorUuid) {
                zone.coordinator = device;
            } else {
                zone.members.push(device);
            }
        }

        // Convert to zones array
        for (const [uuid, zone] of zoneMap) {
            if (zone.coordinator) {
                this.zones.push({
                    uuid: uuid,
                    coordinator: {
                        uuid: zone.coordinator.Uuid,
                        roomName: zone.coordinator.Name,
                        model: 'Sonos Speaker',
                        state: null // Will be populated on getState
                    },
                    members: zone.members.map(m => ({
                        uuid: m.Uuid,
                        roomName: m.Name,
                        model: 'Sonos Speaker'
                    }))
                });
            }
        }
    }

    /**
     * Get a device by room name (case-insensitive)
     */
    _getDevice(roomName) {
        const key = roomName.toLowerCase();
        let device = this.devices.get(key);

        // Try exact match first, then UUID
        if (!device) {
            device = this.devices.get(roomName);
        }

        if (!device) {
            const available = Array.from(this.devices.keys())
                .filter(k => !k.includes('-')) // Filter out UUIDs
                .join(', ');
            throw new Error(`Room "${roomName}" not found. Available rooms: ${available}`);
        }

        return device;
    }

    /**
     * Get all zones/rooms
     * Returns format compatible with node-sonos-http-api /zones
     */
    async getZones() {
        if (!this.initialized) {
            await this.initialize();
        }

        // Update zone states
        for (const zone of this.zones) {
            try {
                const device = this.devices.get(zone.coordinator.uuid);
                if (device) {
                    const state = await this._getDeviceState(device);
                    zone.coordinator.state = state;
                }
            } catch (err) {
                console.error(`Error getting state for ${zone.coordinator.roomName}:`, err.message);
            }
        }

        return this.zones;
    }

    /**
     * Get internal device state using AVTransportService directly
     */
    async _getDeviceState(device) {
        try {
            // Get transport info (playing/paused/stopped)
            const transportInfo = await device.AVTransportService.GetTransportInfo({ InstanceID: 0 });

            // Get position info (current track, elapsed time)
            const positionInfo = await device.AVTransportService.GetPositionInfo({ InstanceID: 0 });

            // Get volume
            const volumeResult = await device.RenderingControlService.GetVolume({ InstanceID: 0, Channel: 'Master' });
            const volume = volumeResult.CurrentVolume || 0;

            // Get play mode (shuffle/repeat)
            let playMode = { shuffle: false, repeat: 'none', crossfade: false };
            try {
                const transportSettings = await device.AVTransportService.GetTransportSettings({ InstanceID: 0 });
                if (transportSettings.PlayMode) {
                    playMode.shuffle = transportSettings.PlayMode.includes('SHUFFLE');
                    if (transportSettings.PlayMode.includes('REPEAT_ONE')) {
                        playMode.repeat = 'one';
                    } else if (transportSettings.PlayMode.includes('REPEAT_ALL') || transportSettings.PlayMode === 'SHUFFLE') {
                        playMode.repeat = 'all';
                    }
                }
            } catch (e) {
                // Ignore play mode errors
            }

            // Parse track metadata
            let currentTrack = null;
            if (positionInfo) {
                const trackMeta = positionInfo.TrackMetaData;
                const trackUri = positionInfo.TrackURI || '';

                // Debug logging
                log('🎵 Track URI:', trackUri);
                if (trackMeta && typeof trackMeta === 'string') {
                    log('📝 TrackMetaData (first 500 chars):', trackMeta.substring(0, 500));
                }

                // TrackMetaData can be an object (Track) or a string
                if (trackMeta && typeof trackMeta === 'object') {
                    currentTrack = {
                        title: trackMeta.Title || 'Unknown',
                        artist: trackMeta.Artist || 'Unknown',
                        album: trackMeta.Album || '',
                        albumArtUri: trackMeta.AlbumArtUri || null,
                        duration: this._parseTime(positionInfo.TrackDuration || '0:00:00'),
                        uri: trackUri
                    };
                } else if (trackMeta && typeof trackMeta === 'string' && trackMeta.length > 0) {
                    // It's XML metadata, try to extract what we can
                    let title = this._extractFromXml(trackMeta, 'dc:title');
                    let artist = this._extractFromXml(trackMeta, 'dc:creator');
                    const album = this._extractFromXml(trackMeta, 'upnp:album');
                    let albumArt = this._extractFromXml(trackMeta, 'upnp:albumArtURI');

                    // For Spotify streams, also check r:streamContent which may have "Artist - Title"
                    if ((!title || title === 'Unknown') && (!artist || artist === 'Unknown')) {
                        const streamContent = this._extractFromXml(trackMeta, 'r:streamContent');
                        if (streamContent && streamContent.includes(' - ')) {
                            const parts = streamContent.split(' - ');
                            artist = parts[0].trim();
                            title = parts.slice(1).join(' - ').trim();
                        }
                    }

                    // Check for Spotify-specific albumArtURI format 
                    if (!albumArt) {
                        // Try upnp:albumArtURI with CDATA
                        const artMatch = trackMeta.match(/upnp:albumArtURI[^>]*>(?:<!\[CDATA\[)?([^\]<]+)/i);
                        if (artMatch) {
                            albumArt = artMatch[1];
                        }
                    }

                    // If we still have no title but have a Spotify URI, try to parse it
                    if ((!title || title === 'Unknown') && trackUri.includes('spotify')) {
                        // Mark as loading - the frontend will need to fetch from Spotify API
                        title = 'Loading...';
                        artist = 'Loading...';
                    }

                    currentTrack = {
                        title: title || 'Unknown',
                        artist: artist || 'Unknown',
                        album: album || '',
                        albumArtUri: albumArt || null,
                        duration: this._parseTime(positionInfo.TrackDuration || '0:00:00'),
                        uri: trackUri
                    };

                    log('🎧 Parsed track:', currentTrack.title, '-', currentTrack.artist);
                } else {
                    // No metadata available
                    currentTrack = {
                        title: 'Unknown',
                        artist: 'Unknown',
                        album: '',
                        albumArtUri: null,
                        duration: 0,
                        uri: trackUri
                    };
                }
            }

            // Map transport state
            let playbackState = 'STOPPED';
            const state = transportInfo.CurrentTransportState;
            if (state === 'PLAYING') {
                playbackState = 'PLAYING';
            } else if (state === 'PAUSED_PLAYBACK') {
                playbackState = 'PAUSED';
            } else if (state === 'TRANSITIONING') {
                playbackState = 'TRANSITIONING';
            }

            return {
                playbackState: playbackState,
                volume: volume,
                elapsedTime: this._parseTime(positionInfo.RelTime || '0:00:00'),
                playMode: playMode,
                currentTrack: currentTrack
            };
        } catch (err) {
            console.error('Error getting device state:', err.message);
            return {
                playbackState: 'STOPPED',
                volume: 0,
                elapsedTime: 0,
                playMode: { shuffle: false, repeat: 'none', crossfade: false },
                currentTrack: null
            };
        }
    }

    /**
     * Extract value from XML string using a simple regex
     */
    _extractFromXml(xml, tag) {
        if (!xml) return null;
        const regex = new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`, 'i');
        const match = xml.match(regex);
        return match ? this._decodeHtmlEntities(match[1]) : null;
    }

    /**
     * Decode HTML entities
     */
    _decodeHtmlEntities(str) {
        if (!str) return str;
        return str
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&apos;/g, "'");
    }

    /**
     * Parse time string "H:MM:SS" to seconds
     */
    _parseTime(timeStr) {
        if (!timeStr || timeStr === 'NOT_IMPLEMENTED') return 0;
        const parts = timeStr.split(':').map(Number);
        if (parts.length === 3) {
            return parts[0] * 3600 + parts[1] * 60 + parts[2];
        } else if (parts.length === 2) {
            return parts[0] * 60 + parts[1];
        }
        return 0;
    }

    /**
     * Format seconds to "H:MM:SS"
     */
    _formatTime(seconds) {
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        const s = Math.floor(seconds % 60);
        return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }

    /**
     * Get state of a specific room
     */
    async getState(roomName) {
        if (!this.initialized) {
            await this.initialize();
        }

        const device = this._getDevice(roomName);
        return await this._getDeviceState(device);
    }

    /**
     * Play (resume playback)
     */
    async play(roomName) {
        const device = this._getDevice(roomName);
        try {
            await device.Play();
            log('▶️ Play command successful for:', roomName);
            return { status: 'success' };
        } catch (err) {
            console.error('▶️ Play error for', roomName, ':', err.message);
            // If nothing is queued, we can't play
            if (err.message.includes('714') || err.message.includes('illegal seek')) {
                throw new Error('Nothing in queue to play. Add a track first.');
            }
            throw err;
        }
    }

    /**
     * Pause
     */
    async pause(roomName) {
        const device = this._getDevice(roomName);
        await device.Pause();
        return { status: 'success' };
    }

    /**
     * Next track
     */
    async next(roomName) {
        const device = this._getDevice(roomName);
        await device.Next();
        return { status: 'success' };
    }

    /**
     * Previous track
     */
    async previous(roomName) {
        const device = this._getDevice(roomName);
        await device.Previous();
        return { status: 'success' };
    }

    /**
     * Set volume (0-100)
     */
    async setVolume(roomName, level) {
        const device = this._getDevice(roomName);
        const vol = Math.max(0, Math.min(100, parseInt(level, 10)));
        await device.SetVolume(vol);
        return { status: 'success', volume: vol };
    }

    /**
     * Set shuffle mode
     */
    async setShuffle(roomName, state) {
        const device = this._getDevice(roomName);
        const shuffleOn = state === 'on' || state === true;

        // Get current mode to preserve repeat
        const transportSettings = await device.AVTransportService.GetTransportSettings({ InstanceID: 0 });
        const currentMode = transportSettings.PlayMode || 'NORMAL';

        let newMode;
        if (shuffleOn) {
            if (currentMode.includes('REPEAT_ONE')) {
                newMode = 'SHUFFLE_REPEAT_ONE';
            } else if (currentMode.includes('REPEAT_ALL') || currentMode === 'SHUFFLE') {
                newMode = 'SHUFFLE';
            } else {
                newMode = 'SHUFFLE_NOREPEAT';
            }
        } else {
            if (currentMode.includes('REPEAT_ONE')) {
                newMode = 'REPEAT_ONE';
            } else if (currentMode.includes('REPEAT_ALL') || currentMode === 'SHUFFLE') {
                newMode = 'REPEAT_ALL';
            } else {
                newMode = 'NORMAL';
            }
        }

        await device.AVTransportService.SetPlayMode({ InstanceID: 0, NewPlayMode: newMode });
        return { status: 'success', shuffle: shuffleOn };
    }

    /**
     * Set repeat mode: none, one, all
     */
    async setRepeat(roomName, mode) {
        const device = this._getDevice(roomName);

        // Get current mode to preserve shuffle
        const transportSettings = await device.AVTransportService.GetTransportSettings({ InstanceID: 0 });
        const currentMode = transportSettings.PlayMode || 'NORMAL';
        const hasShuffle = currentMode.includes('SHUFFLE');

        let newMode;
        if (mode === 'one') {
            newMode = hasShuffle ? 'SHUFFLE_REPEAT_ONE' : 'REPEAT_ONE';
        } else if (mode === 'all') {
            newMode = hasShuffle ? 'SHUFFLE' : 'REPEAT_ALL';
        } else {
            newMode = hasShuffle ? 'SHUFFLE_NOREPEAT' : 'NORMAL';
        }

        await device.AVTransportService.SetPlayMode({ InstanceID: 0, NewPlayMode: newMode });
        return { status: 'success', repeat: mode };
    }

    /**
     * Seek to position in seconds
     */
    async seek(roomName, seconds) {
        const device = this._getDevice(roomName);
        const timeStr = this._formatTime(seconds);
        await device.SeekPosition(timeStr);
        return { status: 'success' };
    }

    /**
     * Play Spotify content immediately
     * URI format: spotify:track:xxx, spotify:album:xxx, spotify:playlist:xxx
     */
    async playSpotify(roomName, spotifyUri) {
        const device = this._getDevice(roomName);

        try {
            log('🎵 Playing Spotify on Sonos:', roomName, '-', spotifyUri);
            log('📍 Device:', device.Name, '- UUID:', device.Uuid);

            // Debug coordinator info
            const coordinatorProp = device.Coordinator;
            log('📍 device.Coordinator:', coordinatorProp?.Name || 'undefined', '- UUID:', coordinatorProp?.Uuid || 'undefined');
            log('📍 Is self-coordinator:', device.Uuid === coordinatorProp?.Uuid);

            // Parse the Spotify URI
            const parts = spotifyUri.split(':');
            const type = parts[1]; // track, album, playlist

            if (type === 'track') {
                // Single tracks work fine with SetAVTransportURI
                log('📀 Playing single track');
                await device.SetAVTransportURI(spotifyUri);
                await device.Play();
                log('✅ Track playing');
            } else if (type === 'collection') {
                // Liked Songs (spotify:collection:tracks) - special case
                // Sonos doesn't support this directly, so we need to handle it differently
                log('❤️ Playing Liked Songs collection');

                // Sonos uses a special "Your Music" container for Liked Songs
                // The format is: x-rincon-cpcontainer:1004206cspotify%3auser%3a{USER_ID}%3acollection?sid=9&flags=8300&sn=7
                // However, without the user ID, we can try using the library method which might work

                // First, make sure we're a standalone coordinator
                try {
                    await device.AVTransportService.BecomeCoordinatorOfStandaloneGroup({ InstanceID: 0 });
                    log('✅ Now standalone coordinator');
                } catch (e) {
                    log('⚠️ Could not become standalone coordinator:', e.message);
                }

                await new Promise(r => setTimeout(r, 500));

                // Clear queue
                try {
                    await device.AVTransportService.RemoveAllTracksFromQueue({ InstanceID: 0 });
                    log('🧹 Queue cleared');
                } catch (e) {
                    log('⚠️ Could not clear queue:', e.message);
                }

                // Try adding the collection to queue
                // The library might handle spotify:collection:tracks or we need to use a specific format
                try {
                    const queueResult = await device.AddUriToQueue(spotifyUri);
                    log('✅ Added to queue, first track:', queueResult?.FirstTrackNumberEnqueued || 1);

                    await device.SwitchToQueue();
                    await device.SeekTrack(queueResult?.FirstTrackNumberEnqueued || 1);
                    await device.Play();
                    log('✅ Playing from queue');
                } catch (queueError) {
                    log('⚠️ Could not add collection directly, trying Your Library format');

                    // Alternative: Use the Sonos "Your Library" format
                    // This requires the Spotify user ID which we might need to get from app.js
                    throw new Error('Liked Songs playback requires Spotify user ID. Please select individual tracks or a playlist instead.');
                }
            } else {
                // Playlists/albums/artists need to be added to queue
                log('📚 Playing collection via queue');

                // First, make sure we're a standalone group (not grouped with others)
                // This ensures we can control the queue
                try {
                    await device.AVTransportService.BecomeCoordinatorOfStandaloneGroup({ InstanceID: 0 });
                    log('✅ Now standalone coordinator');
                } catch (e) {
                    log('⚠️ Could not become standalone coordinator:', e.message);
                }

                // Wait a moment for group to settle
                await new Promise(r => setTimeout(r, 500));

                // Clear queue
                try {
                    await device.AVTransportService.RemoveAllTracksFromQueue({ InstanceID: 0 });
                    log('🧹 Queue cleared');
                } catch (e) {
                    log('⚠️ Could not clear queue:', e.message);
                }

                // Add to queue using the library method
                const queueResult = await device.AddUriToQueue(spotifyUri);
                log('✅ Added to queue, first track:', queueResult?.FirstTrackNumberEnqueued || 1);

                // Switch to queue
                await device.SwitchToQueue();
                log('✅ Switched to queue');

                // Seek to first track
                await device.SeekTrack(queueResult?.FirstTrackNumberEnqueued || 1);

                // Play
                await device.Play();
                log('✅ Playing from queue');
            }

            return { status: 'success' };
        } catch (err) {
            console.error('❌ Error playing Spotify:', err.message);
            console.error('Stack:', err.stack);
            throw err;
        }
    }

    /**
     * Play multiple Spotify tracks (e.g., for Liked Songs)
     * @param {string} roomName - Sonos room name
     * @param {string[]} trackUris - Array of Spotify track URIs
     */
    async playSpotifyTracks(roomName, trackUris) {
        const device = this._getDevice(roomName);

        try {
            log('🎵 Playing', trackUris.length, 'tracks on Sonos:', roomName);

            // First, make sure we're a standalone coordinator
            try {
                await device.AVTransportService.BecomeCoordinatorOfStandaloneGroup({ InstanceID: 0 });
                log('✅ Now standalone coordinator');
            } catch (e) {
                log('⚠️ Could not become standalone coordinator:', e.message);
            }

            await new Promise(r => setTimeout(r, 500));

            // Clear queue
            try {
                await device.AVTransportService.RemoveAllTracksFromQueue({ InstanceID: 0 });
                log('🧹 Queue cleared');
            } catch (e) {
                log('⚠️ Could not clear queue:', e.message);
            }

            // Add all tracks to queue
            let firstTrackNumber = 1;
            for (let i = 0; i < Math.min(trackUris.length, 50); i++) {
                const trackUri = trackUris[i];
                try {
                    const result = await device.AddUriToQueue(trackUri);
                    if (i === 0) {
                        firstTrackNumber = result?.FirstTrackNumberEnqueued || 1;
                    }
                    log(`✅ Added track ${i + 1}/${Math.min(trackUris.length, 50)}`);
                } catch (e) {
                    log(`⚠️ Could not add track ${i + 1}:`, e.message);
                }
            }

            // Switch to queue
            await device.SwitchToQueue();
            log('✅ Switched to queue');

            // Seek to first track
            await device.SeekTrack(firstTrackNumber);

            // Play
            await device.Play();
            log('✅ Playing from queue');

            return { status: 'success', tracksAdded: Math.min(trackUris.length, 50) };
        } catch (err) {
            console.error('❌ Error playing Spotify tracks:', err.message);
            throw err;
        }
    }

    /**
     * Add Spotify content to queue
     */
    async queueSpotify(roomName, spotifyUri) {
        const device = this._getDevice(roomName);

        try {
            const sonosUri = this._spotifyUriToSonosUri(spotifyUri);
            await device.AddUriToQueue(sonosUri);
            return { status: 'success' };
        } catch (err) {
            console.error('Error queueing Spotify:', err.message);
            throw err;
        }
    }

    /**
     * Convert Spotify URI to Sonos-compatible URI
     * Based on: https://github.com/svrooij/node-sonos-ts/blob/main/src/helpers/metadata-helper.ts
     * 
     * Input: spotify:track:4iV5W9uYEdYUVa79Axb7Rh
     * Input: spotify:playlist:37i9dQZF1DXcBWIGoYBM5M
     * Input: spotify:album:xyz
     */
    _spotifyUriToSonosUri(spotifyUri) {
        if (!spotifyUri) {
            throw new Error('No Spotify URI provided');
        }

        // Already in Sonos format
        if (spotifyUri.startsWith('x-sonos-spotify:') ||
            spotifyUri.startsWith('x-rincon-cpcontainer:') ||
            spotifyUri.startsWith('x-sonosapi-')) {
            return spotifyUri;
        }

        const parts = spotifyUri.split(':');
        if (parts.length < 3 || parts[0] !== 'spotify') {
            throw new Error(`Invalid Spotify URI format: ${spotifyUri}`);
        }

        const type = parts[1]; // track, album, playlist, artist, user

        // URL-encode the Spotify URI (: becomes %3a)
        const spotifyUriEncoded = spotifyUri.replace(/:/g, '%3a');

        // sid=9 = Spotify service ID
        // flags=8300 for containers, 8224 for tracks
        // sn=7 = service number (from library docs)

        switch (type) {
            case 'track':
                // Single tracks use x-sonos-spotify format
                return `x-sonos-spotify:${spotifyUriEncoded}?sid=9&flags=8224&sn=7`;

            case 'album':
                // Albums use x-rincon-cpcontainer format
                return `x-rincon-cpcontainer:1004206c${spotifyUriEncoded}?sid=9&flags=8300&sn=7`;

            case 'playlist':
                // Playlists use x-rincon-cpcontainer format  
                return `x-rincon-cpcontainer:1006206c${spotifyUriEncoded}?sid=9&flags=8300&sn=7`;

            case 'artist':
                // Artist top tracks
                return `x-rincon-cpcontainer:100e206c${spotifyUriEncoded}?sid=9&flags=8300&sn=7`;

            case 'user':
                // User's playlist (spotify:user:xxx:playlist:yyy format)
                return `x-rincon-cpcontainer:10062a6c${spotifyUriEncoded}?sid=9&flags=10860&sn=7`;

            case 'collection':
                // Liked songs - special case
                return `x-rincon-cpcontainer:1006206cspotify%3aplaylist%3a37i9dQZF1DWWGFQLoP9qlv?sid=9&flags=8300&sn=7`;

            default:
                // Fallback to track format
                console.warn('Unknown Spotify type:', type, '- treating as track');
                return `x-sonos-spotify:${spotifyUriEncoded}?sid=9&flags=8224&sn=7`;
        }
    }

    /**
     * Check if service is ready
     */
    isReady() {
        return this.initialized && this.devices.size > 0;
    }

    /**
     * Get device count
     */
    getDeviceCount() {
        // Devices are stored by both name and UUID, so divide by 2
        return Math.floor(this.devices.size / 2);
    }

    /**
     * Cancel discovery and cleanup
     */
    async shutdown() {
        try {
            if (this.manager) {
                this.manager.CancelSubscription();
            }
        } catch (err) {
            console.error('Error during Sonos shutdown:', err.message);
        }
    }
}

// Export singleton instance
module.exports = new SonosService();

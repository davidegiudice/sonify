# 🎵 Sonify v1.1

Controller touch per Spotify + Sonos ottimizzato per Raspberry Pi con schermo 480x320.
**Responsive**: funziona anche su tablet, desktop e altri dispositivi.

**Questa versione integra nativamente il controllo Sonos** senza bisogno di server esterni:
- **Spotify API** → ricerca, playlist, album art
- **@svrooij/sonos** → controllo Sonos integrato (play, pause, volume, etc.)

## ✅ Funzionalità

- Selezione dispositivo unificata (Sonos + Spotify devices)
- Controlli riproduzione completi
- Ricerca brani su Spotify
- Le tue playlist
- Controllo volume
- Shuffle e repeat
- Barra progresso interattiva
- UI scura per uso notturno
- Touch-friendly
- **Responsive design** (480x320, tablet, desktop)

## 📋 Requisiti

- Node.js 18+
- Account Spotify Premium
- Casse Sonos sulla stessa rete

## 🚀 Setup Rapido

### 1. Crea l'app Spotify

1. Vai su [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard)
2. Clicca **Create app**
3. Compila:
   - **App name**: `Bed Controller`
   - **Redirect URI**: `http://127.0.0.1:3000/callback`
   - Seleziona **Web API**
4. Salva e copia **Client ID** e **Client Secret**

### 2. Configura il Bed Controller

```bash
cd sonify

# Crea il file .env
cp .env.example .env

# Modifica con le tue credenziali
nano .env
```

Contenuto del `.env`:
```
SPOTIFY_CLIENT_ID=il_tuo_client_id
SPOTIFY_CLIENT_SECRET=il_tuo_client_secret
PORT=3000
REDIRECT_URI=http://127.0.0.1:3000/callback
```



### 3. Installa e Avvia

```bash
npm install
npm start
```

### 4. Usa

1. Apri `http://127.0.0.1:3000`
2. Clicca "Accedi con Spotify"
3. Seleziona un dispositivo (Sonos o altro)
4. Riproduci musica!

## 🏠 Architettura Semplificata

```
┌─────────────────────────────────────────────────────────────┐
│                    Sonify v1.1                       │
│                    (porta 3000)                              │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│    ┌────────────────────┐    ┌──────────────────┐           │
│    │                    │    │                  │           │
│    ▼                    ▼    ▼                  ▼           │
│ ┌──────────┐    ┌───────────────┐    ┌──────────────┐      │
│ │ Spotify  │    │ @svrooij/sonos│    │  Unified     │      │
│ │   API    │    │          │    │  /api/play   │      │
│ │          │    │               │    │              │      │
│ │ • Search │    │ • Discovery   │    │ Decide se    │      │
│ │ • Playlst│    │ • Play/Pause  │    │ usare Sonos  │      │
│ │ • Artwork│    │ • Volume      │    │ o Spotify    │      │
│ │          │    │ • Seek        │    │ API          │      │
│ └──────────┘    └───────────────┘    └──────────────┘      │
│       │                │                                    │
│       ▼                ▼                                    │
│  ┌─────────┐    ┌─────────────────────┐                    │
│  │ Spotify │    │      Sonos LAN      │                    │
│  │  Cloud  │    │ Camera da letto     │                    │
│  │         │    │ Bagno, Salotto...   │                    │
│  └─────────┘    └─────────────────────┘                    │
└─────────────────────────────────────────────────────────────┘
```

**Un solo processo Node.js gestisce tutto!** 

## Installazione su Raspberry Pi

### 1. Setup base

```bash
# Aggiorna il sistema
sudo apt update && sudo apt upgrade -y

# Installa Node.js 18+
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
sudo apt install -y nodejs

# Installa git
sudo apt install -y git
```

### 2. Clona e configura

```bash
cd ~
# Clona o copia il progetto
git clone <your-repo-url> sonify
cd sonify

# Configura
cp .env.example .env
nano .env  # Inserisci le credenziali

# Installa dipendenze
npm install
```

### 3. Servizio systemd

Crea il servizio:

```bash
sudo nano /etc/systemd/system/sonify.service
```

```ini
[Unit]
Description=Spotify Bed Controller
After=network.target

[Service]
ExecStart=/usr/bin/node /home/pi/sonify/server.js
WorkingDirectory=/home/pi/sonify
User=pi
Restart=always
RestartSec=10
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

Attiva il servizio:

```bash
sudo systemctl daemon-reload
sudo systemctl enable sonify
sudo systemctl start sonify
```

### 4. Kiosk mode

```bash
# Installa Chromium se non presente
sudo apt install -y chromium

# Configura autostart
mkdir -p ~/.config/autostart
nano ~/.config/autostart/kiosk.desktop
```

```ini
[Desktop Entry]
Type=Application
Name=Bed Controller Kiosk
Exec=chromium --kiosk --noerrdialogs --disable-infobars --disable-session-crashed-bubble --disable-restore-session-state http://127.0.0.1:3000
```

### 5. Rotazione schermo (se necessario)

```bash
sudo nano /boot/config.txt
```

Aggiungi:
```
display_rotate=1  # 90° orario
# oppure
display_rotate=3  # 90° antiorario
```

### 6. Disabilita screen saver

```bash
sudo nano /etc/lightdm/lightdm.conf
```

Sotto `[Seat:*]`:
```
xserver-command=X -s 0 -dpms
```

## 🔧 Troubleshooting

### I Sonos non appaiono

- Assicurati che il Raspberry Pi sia sulla stessa rete dei Sonos (stessa subnet)
- Verifica che non ci siano firewall che bloccano il discovery multicast
- Riavvia il controller: `sudo systemctl restart sonify`

### Errori 403 su Spotify

I dispositivi Spotify con `is_restricted: true` non sono controllabili.
Usa i Sonos tramite il nostro sistema integrato che bypassa questa limitazione!

### L'artwork non si carica per i Sonos

L'artwork viene preso direttamente dal metadata del Sonos.
Se non appare, potrebbe essere un brano locale senza albumArtUri.

### Verificare lo stato

```bash
# Verifica che il server stia girando
sudo systemctl status sonify

# Vedi i log
sudo journalctl -u sonify -f

# Health check
curl http://127.0.0.1:3000/api/health
```

## 📁 Struttura

```
sonify/
├── server.js              # Backend Express con Sonos integrato
├── lib/
│   └── sonos-service.js   # Modulo gestione Sonos nativo
├── package.json
├── .env                   # Credenziali (da creare)
├── .env.example
└── public/
    ├── index.html         # UI responsive
    ├── css/
    │   └── styles.css     # CSS responsive (no inline!)
    └── js/
        └── app.js         # Logic frontend (no inline!)
```

## 🎯 API Endpoints

### Unified
- `GET /api/devices` - Lista unificata Sonos + Spotify devices
- `GET /api/playback/:type/:id` - Stato riproduzione normalizzato
- `POST /api/play` - Riproduce contenuto sul dispositivo selezionato
- `GET /api/health` - Health check con stato Sonos

### Spotify (proxy)
- `GET /api/spotify/*` - Proxy verso Spotify Web API

### Sonos (nativi)
- `GET /api/sonos/zones` - Lista stanze
- `GET /api/sonos/:room/state` - Stato riproduzione
- `POST /api/sonos/:room/play`
- `POST /api/sonos/:room/pause`
- `POST /api/sonos/:room/next`
- `POST /api/sonos/:room/previous`
- `POST /api/sonos/:room/volume/:level`
- `POST /api/sonos/:room/shuffle/:state`
- `POST /api/sonos/:room/repeat/:mode`
- `POST /api/sonos/:room/seek/:seconds`
- `POST /api/sonos/:room/spotify/now/:uri`
- `POST /api/sonos/:room/spotify/queue/:uri`

## 🔄 Migrazione da v2.0

Se stai migrando dalla versione 2.0:

1. **Rimuovi node-sonos-http-api**: Non serve più!
   ```bash
   rm -rf node-sonos-http-api
   ```

2. **Aggiorna le dipendenze**:
   ```bash
   npm install
   ```

3. **Rimuovi da .env**: `SONOS_API_URL` (non più necessario)

4. **Rimuovi servizio systemd** (se presente):
   ```bash
   sudo systemctl stop sonos-api
   sudo systemctl disable sonos-api
   sudo rm /etc/systemd/system/sonos-api.service
   ```

5. **Riavvia**:
   ```bash
   sudo systemctl restart sonify
   ```

## 📐 Responsive Breakpoints

L'UI si adatta automaticamente a diverse dimensioni schermo:

| Dimensione | Ottimizzazione |
|------------|----------------|
| 480x320 | Raspberry Pi touchscreen (design originale) |
| Tablet (768px+) | Layout espanso, elementi più grandi |
| Desktop (1024px+) | Layout centrato, album art prominente |

## License

MIT

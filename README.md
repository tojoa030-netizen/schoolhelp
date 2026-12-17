# Venn – privat videochat

Dette er en liten, separat videochat-app. Den bruker WebRTC for lyd/video og Socket.IO for signalering.

## Viktig om hvordan den fungerer
- Dette er **privat invitasjon**, ikke offentlig tilfeldig matching.
- Én invitasjon tillater maksimalt to deltakere.
- Video og lyd sendes direkte mellom nettleserne når nettverket tillater det.
- Serveren lagrer ikke video eller lyd.
- Rom forsvinner fra minnet når begge har forlatt det eller serveren starter på nytt.

## Kjør lokalt
Krever Node.js 20 eller nyere.

```bash
npm install
npm run dev
```

Åpne adressen Vite viser (vanligvis `http://localhost:5173`). Kamera fungerer på localhost.

## Bygg og start
```bash
npm run build
npm start
```

Serveren lytter på `PORT` (standard 3001) og serverer `dist`.

## Publisering
Denne appen trenger en vanlig Node-server med WebSocket-støtte. Publiser den som en **Web Service** på for eksempel Render, ikke som en statisk Vercel-side.

1. Last opp prosjektmappen til et nytt GitHub-repo.
2. Opprett en Node Web Service hos hostingleverandøren.
3. Build command: `npm install && npm run build`
4. Start command: `npm start`
5. Bruk Node 20+.

## Nettverksbegrensning
Appen har en offentlig STUN-server konfigurert, men ikke TURN. Derfor kan enkelte nettverk blokkere direkte WebRTC. For mer pålitelig tilkobling må du sette opp en TURN-server og legge den inn i `rtcConfig.iceServers`. Ikke legg TURN-passord direkte i offentlig frontend-kode.

## Sikkerhet
Dette er en prototype for private invitasjoner, ikke en ferdig offentlig tjeneste. Før større lansering må man legge til sikker autentisering, rate limits, misbruksrapportering, personvern-/aldersrutiner og en TURN-tjeneste.

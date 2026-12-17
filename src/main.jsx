import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { io } from "socket.io-client";
import "./style.css";

const socket = io({ autoConnect: true });
const rtcConfig = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
};

function App() {
  const [code, setCode] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [status, setStatus] = useState("Lag en privat invitasjon, eller skriv inn en kode du har fått.");
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [copied, setCopied] = useState(false);
  const localVideo = useRef(null);
  const remoteVideo = useRef(null);
  const localStream = useRef(null);
  const peer = useRef(null);
  const pendingCandidates = useRef([]);

  useEffect(() => {
    const onPeerJoined = async () => {
      setStatus("En person har blitt med. Kobler til …");
      await makeOffer();
    };
    const onSignal = async ({ description, candidate }) => {
      try {
        if (description) {
          await ensurePeer();
          await peer.current.setRemoteDescription(description);
          if (description.type === "offer") {
            const answer = await peer.current.createAnswer();
            await peer.current.setLocalDescription(answer);
            socket.emit("signal", { description: peer.current.localDescription });
          }
          for (const c of pendingCandidates.current) await peer.current.addIceCandidate(c);
          pendingCandidates.current = [];
        }
        if (candidate) {
          if (peer.current?.remoteDescription) await peer.current.addIceCandidate(candidate);
          else pendingCandidates.current.push(candidate);
        }
      } catch (e) {
        setStatus("Kunne ikke opprette video. Prøv å starte samtalen på nytt.");
        console.error(e);
      }
    };
    const onPeerLeft = () => {
      closePeer();
      setConnected(false);
      setStatus("Den andre personen forlot samtalen.");
    };
    socket.on("peer-joined", onPeerJoined);
    socket.on("signal", onSignal);
    socket.on("peer-left", onPeerLeft);
    return () => {
      socket.off("peer-joined", onPeerJoined);
      socket.off("signal", onSignal);
      socket.off("peer-left", onPeerLeft);
    };
  }, []);

  useEffect(() => () => {
    stopLocal();
    closePeer();
  }, []);

  async function getMedia() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Kamera krever HTTPS eller localhost. Åpne nettsiden med en sikker tilkobling.");
    }
    if (!localStream.current) {
      localStream.current = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      if (localVideo.current) localVideo.current.srcObject = localStream.current;
    }
    return localStream.current;
  }

  async function ensurePeer() {
    if (peer.current) return peer.current;
    const pc = new RTCPeerConnection(rtcConfig);
    peer.current = pc;
    const stream = await getMedia();
    stream.getTracks().forEach(track => pc.addTrack(track, stream));
    pc.ontrack = event => {
      if (remoteVideo.current) remoteVideo.current.srcObject = event.streams[0];
      setConnected(true);
      setStatus("Du er i en privat videosamtale.");
    };
    pc.onicecandidate = event => {
      if (event.candidate) socket.emit("signal", { candidate: event.candidate });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") setStatus("Tilkoblingen feilet. Prøv igjen på et annet nettverk.");
    };
    return pc;
  }

  async function makeOffer() {
    try {
      const pc = await ensurePeer();
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit("signal", { description: pc.localDescription });
    } catch (e) {
      setStatus(e.message || "Kunne ikke starte kameraet.");
    }
  }

  async function createRoom() {
    setBusy(true);
    try {
      await getMedia();
      socket.emit("create-room", async result => {
        if (!result?.ok) { setStatus("Kunne ikke lage invitasjon."); setBusy(false); return; }
        setRoomCode(result.code);
        setStatus("Invitasjonen er klar. Send lenken til personen du vil snakke med.");
        setBusy(false);
      });
    } catch (e) {
      setStatus(e.message || "Du må gi tilgang til kamera og mikrofon.");
      setBusy(false);
    }
  }

  async function joinRoom(value = code) {
    const cleaned = value.trim().toLowerCase();
    if (!cleaned) { setStatus("Skriv inn en invitasjonskode først."); return; }
    setBusy(true);
    try {
      await getMedia();
      socket.emit("join-room", { code: cleaned }, result => {
        setBusy(false);
        if (!result?.ok) { setStatus(result?.error || "Kunne ikke bli med."); return; }
        setRoomCode(cleaned);
        setStatus("Du ble med. Venter på at videoen kobles opp …");
      });
    } catch (e) {
      setStatus(e.message || "Du må gi tilgang til kamera og mikrofon.");
      setBusy(false);
    }
  }

  function closePeer() {
    if (peer.current) {
      peer.current.ontrack = null;
      peer.current.close();
      peer.current = null;
    }
    if (remoteVideo.current) remoteVideo.current.srcObject = null;
    pendingCandidates.current = [];
  }
  function stopLocal() {
    localStream.current?.getTracks().forEach(t => t.stop());
    localStream.current = null;
    if (localVideo.current) localVideo.current.srcObject = null;
  }
  function leave() {
    socket.emit("leave-room");
    closePeer();
    stopLocal();
    setRoomCode("");
    setConnected(false);
    setStatus("Du har avsluttet samtalen.");
  }
  function toggleMic() {
    const next = !micOn;
    localStream.current?.getAudioTracks().forEach(t => t.enabled = next);
    setMicOn(next);
  }
  function toggleCamera() {
    const next = !cameraOn;
    localStream.current?.getVideoTracks().forEach(t => t.enabled = next);
    setCameraOn(next);
  }
  async function copyInvite() {
    const url = `${location.origin}/?room=${roomCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setStatus("Kopiering ble blokkert. Kopier lenken fra adressefeltet etter å ha lagt til ?room=" + roomCode);
    }
  }

  useEffect(() => {
    const invited = new URLSearchParams(location.search).get("room");
    if (invited) setCode(invited);
  }, []);

  return <main className="app">
    <header className="topbar">
      <a className="brand" href="#"><span className="brand-mark">V</span> venn<span className="dot">.</span></a>
      <span className="private-pill"><i /> Privat invitasjon</span>
    </header>
    <section className="intro">
      <div className="eyebrow">VIDEOCHAT · ENKELT OG PRIVAT</div>
      <h1>Snakk ansikt til ansikt.</h1>
      <p>Start en privat videosamtale med noen du kjenner. Ingen offentlig tilfeldig matching.</p>
    </section>
    <section className="videos">
      <div className="video-card remote">
        <video ref={remoteVideo} autoPlay playsInline />
        {!connected && <div className="video-placeholder"><div className="avatar">?</div><b>Venter på den andre personen</b><span>Videoen vises her når dere er tilkoblet</span></div>}
        <span className="video-label">DEN ANDRE</span>
      </div>
      <div className="video-card local">
        <video ref={localVideo} autoPlay muted playsInline />
        {!localStream.current && <div className="video-placeholder"><div className="avatar you">Du</div><b>Ditt kamera</b><span>Kameraet starter når du lager eller åpner en invitasjon</span></div>}
        <span className="video-label">DEG</span>
      </div>
    </section>
    <section className="panel">
      {!roomCode ? <>
        <div className="panel-head"><div><h2>Start en samtale</h2><p>Lag en invitasjon eller bruk en kode du har fått.</p></div><span className="lock">🔒</span></div>
        <button className="primary" onClick={createRoom} disabled={busy}>{busy ? "Starter …" : "＋  Lag privat invitasjon"}</button>
        <div className="or"><span>ELLER BLI MED</span></div>
        <div className="join-row">
          <input value={code} onChange={e => setCode(e.target.value)} onKeyDown={e => e.key === "Enter" && joinRoom()} placeholder="Skriv invitasjonskode" />
          <button className="secondary" onClick={() => joinRoom()} disabled={busy}>Bli med</button>
        </div>
      </> : <>
        <div className="panel-head"><div><h2>Samtalen er klar</h2><p>Del invitasjonen med én person du kjenner.</p></div><span className="lock">🔗</span></div>
        <div className="invite-code">{roomCode}</div>
        <button className="primary" onClick={copyInvite}>{copied ? "✓ Kopiert!" : "Kopier invitasjonslenke"}</button>
        <div className="controls">
          <button className={micOn ? "control" : "control off"} onClick={toggleMic}>{micOn ? "🎙 Mikrofon på" : "🔇 Mikrofon av"}</button>
          <button className={cameraOn ? "control" : "control off"} onClick={toggleCamera}>{cameraOn ? "▣ Kamera på" : "Kamera av"}</button>
          <button className="control end" onClick={leave}>Avslutt</button>
        </div>
      </>}
      <div className="status"><span className="status-dot" />{status}</div>
    </section>
    <footer>
      <div><b>Venn</b> · Privat videochat</div>
      <p>Bruk bare invitasjoner med personer du kjenner. Ikke del personlig informasjon med fremmede. Du kan avslutte når som helst.</p>
    </footer>
  </main>;
}

createRoot(document.getElementById("root")).render(<App />);

import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { io } from "socket.io-client";
import "./style.css";

const socket = io({ autoConnect: true });
const rtcConfig = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

function App() {
  const [adult, setAdult] = useState(false);
  const [status, setStatus] = useState("Bekreft at du er 18 år eller eldre for å fortsette.");
  const [searching, setSearching] = useState(false);
  const [matched, setMatched] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [reportOpen, setReportOpen] = useState(false);
  const localVideo = useRef(null);
  const remoteVideo = useRef(null);
  const localStream = useRef(null);
  const peer = useRef(null);
  const pendingCandidates = useRef([]);

  useEffect(() => {
    const onWaiting = () => { setSearching(true); setMatched(false); setStatus("Leter etter en ledig person …"); };
    const onMatched = async ({ initiator }) => {
      setSearching(false); setMatched(true); setStatus("Fant en person! Kobler til video …");
      try {
        const pc = await ensurePeer();
        if (initiator) {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit("signal", { description: pc.localDescription });
        }
      } catch (e) { setStatus(e.message || "Kunne ikke starte videoen."); }
    };
    const onSignal = async ({ description, candidate }) => {
      try {
        const pc = await ensurePeer();
        if (description) {
          await pc.setRemoteDescription(description);
          if (description.type === "offer") {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socket.emit("signal", { description: pc.localDescription });
          }
          for (const c of pendingCandidates.current) await pc.addIceCandidate(c);
          pendingCandidates.current = [];
        }
        if (candidate) {
          if (pc.remoteDescription) await pc.addIceCandidate(candidate);
          else pendingCandidates.current.push(candidate);
        }
      } catch { setStatus("Videoen kunne ikke kobles til. Prøv Neste."); }
    };
    const onPeerLeft = () => {
      closePeer(); setMatched(false); setSearching(false); setStatus("Den andre personen har forlatt samtalen.");
    };
    socket.on("waiting", onWaiting);
    socket.on("matched", onMatched);
    socket.on("signal", onSignal);
    socket.on("peer-left", onPeerLeft);
    socket.on("search-cancelled", () => { setSearching(false); setStatus("Søket er stoppet."); });
    socket.on("report-received", () => setStatus("Rapporten er sendt til serverloggen. Den er ikke automatisk vurdert av moderator."));
    socket.on("reported-and-disconnected", () => setStatus("Du ble koblet fra etter en rapport."));
    return () => {
      socket.off("waiting", onWaiting); socket.off("matched", onMatched);
      socket.off("signal", onSignal); socket.off("peer-left", onPeerLeft);
      socket.off("search-cancelled"); socket.off("report-received"); socket.off("reported-and-disconnected");
    };
  }, []);

  useEffect(() => () => { stopLocal(); closePeer(); }, []);

  async function getMedia() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Kamera krever en sikker HTTPS-tilkobling.");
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
      setStatus("Du er koblet til. Ikke del personlig informasjon.");
    };
    pc.onicecandidate = event => { if (event.candidate) socket.emit("signal", { candidate: event.candidate }); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") setStatus("Tilkoblingen feilet. Prøv Neste eller et annet nettverk.");
    };
    return pc;
  }
  function closePeer() {
    if (peer.current) { peer.current.ontrack = null; peer.current.close(); peer.current = null; }
    if (remoteVideo.current) remoteVideo.current.srcObject = null;
    pendingCandidates.current = [];
  }
  function stopLocal() {
    localStream.current?.getTracks().forEach(t => t.stop());
    localStream.current = null;
    if (localVideo.current) localVideo.current.srcObject = null;
  }
  async function start() {
    if (!adult) { setStatus("Du må bekrefte at du er 18 år eller eldre."); return; }
    try {
      setStatus("Ber om tilgang til kamera og mikrofon …");
      await getMedia();
      socket.emit("find-partner");
    } catch (e) { setStatus(e.message || "Tillat tilgang til kamera og mikrofon."); }
  }
  function next() {
    closePeer(); setMatched(false); setSearching(true); setStatus("Leter etter en ny person …");
    socket.emit("next-partner");
  }
  function stop() {
    socket.emit("cancel-search"); closePeer(); stopLocal();
    setMatched(false); setSearching(false); setStatus("Du har avsluttet videochatten.");
  }
  function toggleMic() {
    const value = !micOn;
    localStream.current?.getAudioTracks().forEach(t => t.enabled = value);
    setMicOn(value);
  }
  function toggleCamera() {
    const value = !cameraOn;
    localStream.current?.getVideoTracks().forEach(t => t.enabled = value);
    setCameraOn(value);
  }
  function report(reason) {
    socket.emit("report-peer", { reason });
    setReportOpen(false); closePeer(); setMatched(false); setStatus("Rapport sendt til serverloggen. Personen er koblet fra.");
  }

  return <main className="app">
    <header className="topbar">
      <a className="brand" href="#"><span className="brand-mark">V</span> venn<span className="dot">.</span></a>
      <span className="private-pill"><i /> 18+ videochat</span>
    </header>
    <section className="intro">
      <div className="eyebrow">TILFELDIG VIDEOCHAT · 18+</div>
      <h1>Møt nye mennesker.</h1>
      <p>Du kobles automatisk til en annen person som er pålogget.</p>
    </section>
    <section className="videos">
      <div className="video-card remote">
        <video ref={remoteVideo} autoPlay playsInline />
        {!matched && <div className="video-placeholder"><div className="avatar">?</div><b>{searching ? "Leter etter noen …" : "Ingen tilkoblet"}</b><span>{searching ? "Vent litt mens vi finner en person" : "Trykk Start for å møte noen"}</span></div>}
        <span className="video-label">DEN ANDRE</span>
      </div>
      <div className="video-card local">
        <video ref={localVideo} autoPlay muted playsInline />
        {!localStream.current && <div className="video-placeholder"><div className="avatar you">Du</div><b>Ditt kamera</b><span>Kameraet starter når du trykker Start</span></div>}
        <span className="video-label">DEG</span>
      </div>
    </section>
    <section className="panel">
      <div className="panel-head"><div><h2>{matched ? "Du er i en samtale" : searching ? "Søker etter en person" : "Klar for å møte noen?"}</h2><p>{matched ? "Trykk Neste for å møte noen andre." : "Tilfeldig matching med andre påloggede brukere."}</p></div><span className="lock">18+</span></div>
      <label style={{display:"flex",gap:10,alignItems:"flex-start",fontSize:12,color:"#c4c8d8",marginBottom:15,lineHeight:1.5}}>
        <input type="checkbox" checked={adult} onChange={e => setAdult(e.target.checked)} />
        Jeg bekrefter at jeg er 18 år eller eldre.
      </label>
      {!matched && !searching && <button className="primary" onClick={start}>Start videochat</button>}
      {searching && <button className="primary" onClick={stop}>Stopp søk</button>}
      {matched && <div className="controls">
        <button className={micOn ? "control" : "control off"} onClick={toggleMic}>{micOn ? "Mikrofon på" : "Mikrofon av"}</button>
        <button className={cameraOn ? "control" : "control off"} onClick={toggleCamera}>{cameraOn ? "Kamera på" : "Kamera av"}</button>
        <button className="control" onClick={next}>Neste person</button>
        <button className="control end" onClick={stop}>Avslutt</button>
        <button className="control end" onClick={() => setReportOpen(v => !v)}>Rapporter</button>
      </div>}
      {reportOpen && <div className="controls">
        <button className="control end" onClick={() => report("Upassende oppførsel")}>Upassende oppførsel</button>
        <button className="control end" onClick={() => report("Trakassering")}>Trakassering</button>
        <button className="control end" onClick={() => report("Annet")}>Annet</button>
      </div>}
      <div className="status"><span className="status-dot" />{status}</div>
    </section>
    <footer>
      <div><b>Venn</b> · Tilfeldig videochat</div>
      <p>18+ bekreftes med egen erklæring, ikke ID-kontroll. Rapporter blir bare skrevet til serverloggen og ikke vurdert automatisk av moderator. Ikke del personlig informasjon.</p>
    </footer>
  </main>;
}
createRoot(document.getElementById("root")).render(<App />);

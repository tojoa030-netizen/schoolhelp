import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { io } from "socket.io-client";
import "./style.css";

const socket = io({ autoConnect: true });
const rtcConfig = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
const choices = ["Stein", "Saks", "Papir"];
const winner = (a, b) => a === b ? "Uavgjort!" : (
  (a === "Stein" && b === "Saks") || (a === "Saks" && b === "Papir") || (a === "Papir" && b === "Stein")
    ? "Du vant!" : "Den andre vant!"
);

function App() {
  const [adult, setAdult] = useState(false);
  const [status, setStatus] = useState("Bekreft at du er 18 år eller eldre for å fortsette.");
  const [searching, setSearching] = useState(false);
  const [matched, setMatched] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [reportOpen, setReportOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [activeGame, setActiveGame] = useState("stein");
  const [myMove, setMyMove] = useState("");
  const [theirMove, setTheirMove] = useState("");
  const [truthText, setTruthText] = useState("");
  const [lieText, setLieText] = useState("");
  const [thirdText, setThirdText] = useState("");
  const [lieIndex, setLieIndex] = useState("2");
  const [guess, setGuess] = useState("");
  const [theirStatements, setTheirStatements] = useState(null);
  const [revealedStatementIndex, setRevealedStatementIndex] = useState(null);
  const [opponentGuess, setOpponentGuess] = useState(null);
  const [board, setBoard] = useState(Array(9).fill(""));
  const [myMark, setMyMark] = useState("X");
  const [turn, setTurn] = useState("X");
  const [gameNotice, setGameNotice] = useState("Velg et spill og spill sammen.");
  const localVideo = useRef(null);
  const remoteVideo = useRef(null);
  const localStream = useRef(null);
  const peer = useRef(null);
  const pendingCandidates = useRef([]);

  useEffect(() => {
    const onWaiting = () => { setSearching(true); setMatched(false); setStatus("Leter etter en ledig person …"); };
    const onMatched = async ({ initiator }) => {
      setSearching(false); setMatched(true); setStatus("Fant en person! Kobler til video …");
      setChatMessages([]); resetGames();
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
    const onChat = item => setChatMessages(prev => [...prev, { ...item, own: false }].slice(-100));
    const onGame = ({ game, action }) => {
      if (game === "stein") setTheirMove(action.move || "");
      if (game === "tre") {
        if (Array.isArray(action.board) && action.board.length === 9) setBoard(action.board);
        if (action.turn) setTurn(Array.isArray(action.board) && action.board.every(v => !v) ? (action.myMark === "X" ? "O" : "X") : action.turn);
        if (action.myMark) setMyMark(action.myMark === "X" ? "O" : "X");
        if (action.notice) setGameNotice(action.notice);
      }
      if (game === "to-sannheter") {
        if (action.statements) { setTheirStatements(action); setRevealedStatementIndex(null); setGuess(""); setOpponentGuess(null); }
        if (action.guess !== undefined) setOpponentGuess(Number(action.guess));
      }
    };
    socket.on("waiting", onWaiting);
    socket.on("matched", onMatched);
    socket.on("signal", onSignal);
    socket.on("peer-left", onPeerLeft);
    socket.on("chat-message", onChat);
    socket.on("game-action", onGame);
    socket.on("search-cancelled", () => { setSearching(false); setStatus("Søket er stoppet."); });
    socket.on("report-received", () => setStatus("Rapporten er sendt til serverloggen. Den er ikke automatisk vurdert av moderator."));
    socket.on("reported-and-disconnected", () => setStatus("Du ble koblet fra etter en rapport."));
    return () => {
      socket.off("waiting", onWaiting); socket.off("matched", onMatched);
      socket.off("signal", onSignal); socket.off("peer-left", onPeerLeft);
      socket.off("chat-message", onChat); socket.off("game-action", onGame);
      socket.off("search-cancelled"); socket.off("report-received"); socket.off("reported-and-disconnected");
    };
  }, []);

  useEffect(() => () => { stopLocal(); closePeer(); }, []);

  function resetGames() {
    setMyMove(""); setTheirMove(""); setTruthText(""); setLieText(""); setThirdText(""); setLieIndex("2"); setGuess("");
    setTheirStatements(null); setRevealedStatementIndex(null); setOpponentGuess(null); setBoard(Array(9).fill("")); setMyMark("X"); setTurn("X");
    setGameNotice("Velg et spill og spill sammen.");
  }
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
  function sendChat(e) {
    e.preventDefault();
    const message = chatInput.trim().slice(0, 500);
    if (!message || !matched) return;
    setChatMessages(prev => [...prev, { message, at: Date.now(), own: true }].slice(-100));
    socket.emit("chat-message", { message });
    setChatInput("");
  }
  function sendGame(game, action) { socket.emit("game-action", { game, action }); }
  function playMove(move) {
    setMyMove(move);
    sendGame("stein", { move });
  }
  function submitStatements() {
    if (!truthText.trim() || !lieText.trim() || !thirdText.trim()) return;
    const statements = [truthText.trim(), lieText.trim(), thirdText.trim()];
    sendGame("to-sannheter", { statements, lieIndex: Number(lieIndex) });
    setGameNotice("Påstandene er sendt. Be den andre gjette hvilken som er løgn.");
  }
  function submitGuess(index) {
    setGuess(String(index));
    setRevealedStatementIndex(index);
    sendGame("to-sannheter", { guess: index });
  }
  function playCell(index) {
    if (board[index] || winnerMark(board) || turn !== myMark) return;
    const nextBoard = [...board]; nextBoard[index] = myMark;
    const nextTurn = myMark === "X" ? "O" : "X";
    setBoard(nextBoard); setTurn(nextTurn);
    const notice = winnerMark(nextBoard) ? (winnerMark(nextBoard) === myMark ? "Du vant tre på rad!" : "Den andre vant tre på rad!") : nextBoard.every(Boolean) ? "Uavgjort!" : "Venter på den andre …";
    setGameNotice(notice);
    sendGame("tre", { board: nextBoard, turn: nextTurn, myMark, notice });
  }
  function resetTicTacToe() {
    const fresh = Array(9).fill("");
    setBoard(fresh); setMyMark("X"); setTurn("X"); setGameNotice("Nytt spill. Du er X.");
    sendGame("tre", { board: fresh, turn: "X", myMark: "X", notice: "Nytt spill startet." });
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
        <button className="control next-button" onClick={next}>Neste person</button>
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
    <section className="video-social-layout">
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
    <section className="social-grid">
      <div className="social-card chat-card">
        <h2>Chat</h2>
        <div className="chat-log">
          {!matched && <p className="muted">Koble til en person for å chatte.</p>}
          {matched && chatMessages.length === 0 && <p className="muted">Skriv en melding for å starte chatten.</p>}
          {chatMessages.map((m, i) => <div className={m.own ? "chat-bubble own" : "chat-bubble"} key={i}><span>{m.own ? "Deg" : "Den andre"}</span>{m.message}</div>)}
        </div>
        <form className="chat-form" onSubmit={sendChat}>
          <input value={chatInput} onChange={e => setChatInput(e.target.value)} maxLength={500} placeholder={matched ? "Skriv en melding …" : "Vent på tilkobling …"} disabled={!matched} />
          <button className="secondary" type="submit" disabled={!matched}>Send</button>
        </form>
      </div>
      <div className="social-card games-card">
        <h2>Spill sammen</h2>
        <div className="game-tabs">
          <button className={activeGame === "stein" ? "game-tab selected" : "game-tab"} onClick={() => setActiveGame("stein")}>Stein, saks, papir</button>
          <button className={activeGame === "to-sannheter" ? "game-tab selected" : "game-tab"} onClick={() => setActiveGame("to-sannheter")}>To sannheter og én løgn</button>
          <button className={activeGame === "tre" ? "game-tab selected" : "game-tab"} onClick={() => setActiveGame("tre")}>Tre på rad</button>
        </div>
        {activeGame === "stein" && <div className="game-content">
          <p>Velg stein, saks eller papir samtidig.</p>
          <div className="move-buttons">{choices.map(c => <button className="control" key={c} onClick={() => playMove(c)}>{c}</button>)}</div>
          <p className="game-result">Ditt valg: {myMove || "–"} · {theirMove ? "Den andre har valgt." : "Venter på den andre …"}</p>
          {myMove && theirMove && <b>{winner(myMove, theirMove)}</b>}
        </div>}
        {activeGame === "to-sannheter" && <div className="game-content">
          <p>Skriv tre påstander om deg selv: to sanne og én løgn. Den andre skal gjette løgnen.</p>
          <input className="game-input" value={truthText} onChange={e => setTruthText(e.target.value)} placeholder="Påstand 1" maxLength={160} />
          <input className="game-input" value={lieText} onChange={e => setLieText(e.target.value)} placeholder="Påstand 2" maxLength={160} />
          <input className="game-input" value={thirdText} onChange={e => setThirdText(e.target.value)} placeholder="Påstand 3" maxLength={160} />
          <label className="lie-select-label">Hvilken påstand er løgn?
            <select className="game-input" value={lieIndex} onChange={e => setLieIndex(e.target.value)}><option value="0">Påstand 1</option><option value="1">Påstand 2</option><option value="2">Påstand 3</option></select>
          </label>
          <button className="primary game-submit" onClick={submitStatements}>Send påstandene</button>
          {theirStatements?.statements && <div className="statement-list"><b>Den andres påstander</b>{theirStatements.statements.map((s, i) => <button className="control statement-choice" key={i} onClick={() => submitGuess(i)}>{i + 1}. {s}{revealedStatementIndex === i ? (Number(theirStatements.lieIndex) === i ? " — Dette er løgnen!" : " — Dette er sant!") : ""}</button>)}</div>}
          {opponentGuess !== null && <p className="answer-feedback">Den andre valgte påstand {opponentGuess + 1}. {opponentGuess === Number(lieIndex) ? "Riktig – de fant løgnen!" : "Feil – det var en sann påstand. Løgnen var påstand " + (Number(lieIndex) + 1) + "."}</p>}
          {revealedStatementIndex !== null && <p className="answer-feedback">{Number(theirStatements.lieIndex) === revealedStatementIndex ? "Riktig! Du fant løgnen." : "Ikke helt – dette var en sann påstand."}</p>}
        </div>}
        {activeGame === "tre" && <div className="game-content">
          <p>{gameNotice} Du er {myMark}.</p>
          <div className="tic-grid">{board.map((cell, i) => <button key={i} className="tic-cell" onClick={() => playCell(i)} disabled={!!cell || !!winnerMark(board) || turn !== myMark}>{cell}</button>)}</div>
          <button className="control" onClick={resetTicTacToe}>Start på nytt</button>
        </div>}
      </div>
    </section>
    </section>


    <footer>
      <div><b>Venn</b> · Tilfeldig videochat</div>
      <p>18+ bekreftes med egen erklæring, ikke ID-kontroll. Rapporter blir bare skrevet til serverloggen og ikke vurdert automatisk av moderator. Ikke del personlig informasjon.</p>
    </footer>
  </main>;
}
function winnerMark(board) {
  const lines = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
  for (const [a,b,c] of lines) if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a];
  return "";
}
createRoot(document.getElementById("root")).render(<App />);

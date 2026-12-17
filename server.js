import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { fileURLToPath } from "url";
import path from "path";

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: true } });
const PORT = process.env.PORT || 3001;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const waiting = [];
const partners = new Map();

function removeFromQueue(socket) {
  const index = waiting.indexOf(socket.id);
  if (index !== -1) waiting.splice(index, 1);
}
function leaveMatch(socket, notify = true) {
  const peerId = partners.get(socket.id);
  partners.delete(socket.id);
  if (peerId) {
    partners.delete(peerId);
    const peer = io.sockets.sockets.get(peerId);
    if (peer && notify) peer.emit("peer-left");
  }
}
function findMatch(socket) {
  removeFromQueue(socket);
  leaveMatch(socket);
  while (waiting.length) {
    const peerId = waiting.shift();
    const peer = io.sockets.sockets.get(peerId);
    if (!peer || peer.id === socket.id || partners.has(peerId)) continue;
    partners.set(socket.id, peerId);
    partners.set(peerId, socket.id);
    socket.emit("matched", { initiator: true });
    peer.emit("matched", { initiator: false });
    return;
  }
  waiting.push(socket.id);
  socket.emit("waiting");
}
function sendToPartner(socket, event, payload) {
  const peerId = partners.get(socket.id);
  if (peerId) io.to(peerId).emit(event, { ...payload, from: socket.id });
}

io.on("connection", socket => {
  socket.on("find-partner", () => findMatch(socket));
  socket.on("next-partner", () => findMatch(socket));
  socket.on("cancel-search", () => {
    removeFromQueue(socket);
    leaveMatch(socket);
    socket.emit("search-cancelled");
  });
  socket.on("signal", payload => {
    const peerId = partners.get(socket.id);
    if (peerId) io.to(peerId).emit("signal", payload);
  });
  socket.on("chat-message", payload => {
    const message = String(payload?.message || "").trim().slice(0, 500);
    if (message) sendToPartner(socket, "chat-message", { message, at: Date.now() });
  });
  socket.on("game-action", payload => {
    if (!payload || typeof payload !== "object") return;
    sendToPartner(socket, "game-action", {
      game: String(payload.game || "").slice(0, 30),
      action: payload.action && typeof payload.action === "object" ? payload.action : {}
    });
  });
  socket.on("report-peer", ({ reason } = {}) => {
    const peerId = partners.get(socket.id);
    console.warn("[USER REPORT]", {
      reporter: socket.id,
      reported: peerId || null,
      reason: String(reason || "Annet").slice(0, 300),
      at: new Date().toISOString()
    });
    if (peerId) {
      const peer = io.sockets.sockets.get(peerId);
      if (peer) peer.emit("reported-and-disconnected");
      partners.delete(peerId);
      partners.delete(socket.id);
    }
    socket.emit("report-received");
  });
  socket.on("disconnect", () => {
    removeFromQueue(socket);
    leaveMatch(socket);
  });
});

app.use(express.static(path.join(__dirname, "dist")));
app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "dist", "index.html")));
httpServer.listen(PORT, "0.0.0.0", () => console.log(`Videochat listening on ${PORT}`));

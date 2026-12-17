import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { fileURLToPath } from "url";
import path from "path";
import crypto from "crypto";

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: true } });
const PORT = process.env.PORT || 3001;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const rooms = new Map();
const makeCode = () => crypto.randomBytes(5).toString("hex");

io.on("connection", (socket) => {
  socket.on("create-room", (callback) => {
    let code = makeCode();
    while (rooms.has(code)) code = makeCode();
    rooms.set(code, new Set([socket.id]));
    socket.join(code);
    socket.data.room = code;
    callback?.({ ok: true, code });
  });

  socket.on("join-room", ({ code }, callback) => {
    const roomCode = String(code || "").trim().toLowerCase();
    const room = rooms.get(roomCode);
    if (!room) return callback?.({ ok: false, error: "Invitasjonen finnes ikke eller er utløpt." });
    if (room.size >= 2) return callback?.({ ok: false, error: "Denne samtalen er allerede full." });
    room.add(socket.id);
    socket.join(roomCode);
    socket.data.room = roomCode;
    callback?.({ ok: true });
    socket.to(roomCode).emit("peer-joined");
  });

  socket.on("signal", ({ description, candidate }) => {
    const room = socket.data.room;
    if (!room || !rooms.has(room)) return;
    socket.to(room).emit("signal", { description, candidate });
  });

  socket.on("leave-room", () => leave(socket));
  socket.on("disconnect", () => leave(socket));
});

function leave(socket) {
  const roomCode = socket.data.room;
  if (!roomCode) return;
  socket.to(roomCode).emit("peer-left");
  const room = rooms.get(roomCode);
  if (room) {
    room.delete(socket.id);
    if (room.size === 0) rooms.delete(roomCode);
  }
  socket.leave(roomCode);
  socket.data.room = null;
}

app.use(express.static(path.join(__dirname, "dist")));
app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "dist", "index.html")));

httpServer.listen(PORT, () => console.log(`Venn videochat listening on ${PORT}`));

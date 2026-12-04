const express = require("express");
const fs = require("fs");
const path = require("path");

const { TOKEN, PHONE_ID, VERIFY_TOKEN, FLOW_ID, ADMIN, STICKER_URL, FLOW_MODE = "draft", PORT = 3000 } = process.env;

const API = `https://graph.facebook.com/v21.0/${PHONE_ID}/messages`;
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const DB = path.join(__dirname, "registrations.json");
const SHOTS = path.join(__dirname, "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

const load = () => { try { return JSON.parse(fs.readFileSync(DB, "utf8")); } catch { return []; } };
const save = (d) => fs.writeFileSync(DB, JSON.stringify(d, null, 2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function send(body) {
  const r = await fetch(API, {
    method: "POST",
    headers: { ...AUTH, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...body }),
  });
  if (!r.ok) console.error("Send error:", await r.text());
}

const text = (to, body) => send({ to, type: "text", text: { body } });

const sendFlow = (to) => send({
  to, type: "interactive",
  interactive: {
    type: "flow",
    body: { text: "Tournament me register karne ke liye form bharo" },
    action: {
      name: "flow",
      parameters: {
        flow_message_version: "3",
        flow_token: "ff_reg",
        flow_id: FLOW_ID,
        flow_cta: "Register Now",
        flow_action: "navigate",
        flow_action_payload: { screen: "REGISTER" },
        ...(FLOW_MODE === "draft" ? { mode: "draft" } : {}),
      },
    },
  },
});

const askMore = (to, name, uid) => send({
  to, type: "interactive",
  interactive: {
    type: "button",
    body: { text: `Registered: ${name} - ${uid}\nAur player add karna hai?` },
    action: { buttons: [
      { type: "reply", reply: { id: "ADD_MORE", title: "Aur add karo" } },
      { type: "reply", reply: { id: "DONE", title: "Done" } },
    ] },
  },
});

async function handleForm(from, data) {
  const name = String(data.ff_name || "").trim();
  const uid = String(data.ff_uid || "").trim();
  if (!name || !/^\d{8,12}$/.test(uid)) {
    await text(from, "UID galat hai. UID sirf number hona chahiye (8 se 12 digit). Dobara form bharo.");
    return sendFlow(from);
  }
  const all = load();
  if (all.some((r) => r.uid === uid)) {
    await text(from, "Ye UID pehle se registered hai. Doosra UID daalo.");
    return sendFlow(from);
  }
  all.push({ phone: from, name, uid, time: new Date().toISOString() });
  save(all);
  if (STICKER_URL) await send({ to: from, type: "sticker", sticker: { link: STICKER_URL } });
  await text(from, "Congratulations! Registration ho gaya.");
  return askMore(from, name, uid);
}

async function handleShot(from, image) {
  const meta = await fetch(`https://graph.facebook.com/v21.0/${image.id}`, { headers: AUTH }).then((r) => r.json());
  const buf = Buffer.from(await (await fetch(meta.url, { headers: AUTH })).arrayBuffer());
  const file = `${from}_${Date.now()}.jpg`;
  fs.writeFileSync(path.join(SHOTS, file), buf);
  const players = load().filter((r) => r.phone === from).map((r) => `${r.name} (${r.uid})`).join(", ");
  await text(from, "Screenshot mil gaya.");
  if (ADMIN) await text(ADMIN, `Screenshot: ${from}\nCaption: ${image.caption || "-"}\nPlayers: ${players || "-"}\nFile: ${file}`);
}

function adminRoom(t) {
  const [, id, pass, mins] = t.trim().split(/\s+/);
  if (!id || !pass) return text(ADMIN, "Format: ROOM <id> <password> [minute baad]");
  const phones = [...new Set(load().map((r) => r.phone))];
  const delay = (parseInt(mins) || 0) * 60000;
  setTimeout(async () => {
    for (const p of phones) {
      await text(p, `Room ID: ${id}\nPassword: ${pass}\nAll the best!`);
      await sleep(300);
    }
    await text(ADMIN, `Room details ${phones.length} logon ko bhej diye.`);
  }, delay);
  return text(ADMIN, `${phones.length} logon ko ${parseInt(mins) || 0} minute baad bhejunga.`);
}

const app = express();
app.use(express.json());

app.get("/webhook", (req, res) => {
  if (req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === VERIFY_TOKEN) {
    return res.status(200).send(req.query["hub.challenge"]);
  }
  res.sendStatus(403);
});

app.post("/webhook", async (req, res) => {
  res.sendStatus(200);
  try {
    const msg = req.body.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
    if (!msg) return;
    const from = msg.from;
    if (from === ADMIN && msg.type === "text" && /^room\s/i.test(msg.text.body)) return adminRoom(msg.text.body);
    if (msg.type === "interactive") {
      const i = msg.interactive;
      if (i.type === "nfm_reply") return handleForm(from, JSON.parse(i.nfm_reply.response_json));
      if (i.type === "button_reply") {
        if (i.button_reply.id === "ADD_MORE") return sendFlow(from);
        return text(from, "Thanks! Room details match se pehle milenge.");
      }
    }
    if (msg.type === "image") return handleShot(from, msg.image);
    return sendFlow(from);
  } catch (e) {
    console.error(e);
  }
});

app.listen(PORT, () => console.log("Server chal raha hai, port", PORT));

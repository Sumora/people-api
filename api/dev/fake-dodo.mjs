// A stand-in for Dodo Payments, for local work: no money, no account.
//   node dev/fake-dodo.mjs            listens on 127.0.0.1:8081
// It opens checkouts, and its "Pay" button sends a signed message to the API like the real one.
import { createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:http";
const PORT = Number(process.env.PORT ?? 8081);
const API = process.env.API ?? "http://localhost:8787";
const KEY = Buffer.from((process.env.DODO_WEBHOOK_KEY ?? "whsec_bG9jYWwtb25seS13ZWJob29rLWtleQ==").replace(/^whsec_/, ""), "base64");
const checkouts = new Map();

async function tell(type, data) {
  const body = JSON.stringify({ business_id: "bus_local", type, timestamp: new Date().toISOString(), data });
  const id = `msg_${randomBytes(8).toString("hex")}`;
  const time = String(Math.floor(Date.now() / 1000));
  const signature = `v1,${createHmac("sha256", KEY).update(`${id}.${time}.${body}`).digest("base64")}`;
  const res = await fetch(`${API}/hooks/dodo`, { method: "POST", body, headers: { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": time, "webhook-signature": signature } });
  console.log(`${type}: the API answered ${res.status}`);
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  let text = "";
  for await (const chunk of req) text += chunk;
  if (req.method === "POST" && url.pathname === "/checkouts") {
    const id = `cks_${randomBytes(8).toString("hex")}`;
    checkouts.set(id, JSON.parse(text));
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ session_id: id, checkout_url: `http://127.0.0.1:${PORT}/pay/${id}` }));
  }
  const id = url.pathname.split("/")[2];
  const ask = checkouts.get(id);
  if (!ask) return res.writeHead(404).end("no such checkout");
  if (req.method === "POST") {
    const payment = `pay_${randomBytes(8).toString("hex")}`;
    res.writeHead(303, { location: ask.return_url }).end();
    setTimeout(() => tell("payment.succeeded", { payload_type: "Payment", payment_id: payment, checkout_session_id: id, total_amount: 1000, currency: "USD", refund_status: null, product_cart: ask.product_cart, metadata: ask.metadata }), 1500);
    return;
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<!doctype html><title>Not a real checkout</title><h1>Not a real checkout</h1><p>${ask.product_cart[0].product_id.replace(/[^\w]/g, "")}</p><form method="post"><button>Pay</button></form>`);
}).listen(PORT, "127.0.0.1", () => console.log(`fake Dodo on http://127.0.0.1:${PORT}`));

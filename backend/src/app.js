const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");

const webhookRoutes = require("./routes/webhook.routes");
const authRoutes = require("./routes/auth.routes");
const eventsRoutes = require("./routes/events.routes");
const repositoryRoutes = require("./routes/repositories.routes");
const aiRoutes = require("./routes/ai.routes");

const app = express();

app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    credentials: true,
  })
);

const webhookLimit = Number(process.env.GITHUB_WEBHOOK_LIMIT_BYTES || 2 * 1024 * 1024);
if (!Number.isSafeInteger(webhookLimit) || webhookLimit <= 0) {
  throw new Error("GITHUB_WEBHOOK_LIMIT_BYTES must be a positive integer");
}

app.use(cookieParser());
app.use("/api/webhooks", express.json({
  limit: webhookLimit,
  verify: (req, res, buffer) => {
    req.rawBody = buffer;
  },
}), webhookRoutes);

app.use(express.json({ limit: "100kb" }));
app.use("/api/auth", authRoutes);
app.use("/api/repositories", repositoryRoutes);
app.use("/api/events", eventsRoutes);
app.use("/api/ai", aiRoutes);

app.get("/", (req, res) => {
  res.status(200).json({
    message: "App is Running",
  });
});

app.get("/api/health", (req, res) => {
  res.status(200).json({
    ok: true,
    status: "healthy",
    uptimeSeconds: Math.round(process.uptime()),
  });
});

module.exports = app;

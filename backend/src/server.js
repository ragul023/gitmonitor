require("dotenv").config();

const { logOperation } = require("./services/structuredLog.service");
const app = require("./app");
const connectDB = require("./config/db.js");
const pgvector = require("./services/pgvector.service");
const { recoverMissedWebhooksOnStartup } = require("./services/webhookRecovery.service");
const { recoverStaleRagJobsOnStartup } = require("./services/rag-queue.service");

const PORT = process.env.PORT || 3000;

const startServer = async () => {
    await connectDB();

    try {
        await recoverStaleRagJobsOnStartup();
    } catch {
        logOperation("rag_recovery", "failed");
    }

    if (pgvector.isPgVectorEnabled()) {
        try {
            await pgvector.ensureSchema();
            console.log("pgvector schema is ready");
        } catch (pgError) {
            console.warn("pgvector initialization deferred:", pgError.message);
        }
    }

    app.listen(PORT, () => {
        console.log(`Server is running on ${PORT}`);
        const timer = setTimeout(() => {
            void recoverMissedWebhooksOnStartup().catch(() => {
                logOperation("webhook_recovery", "failed");
            });
        }, 3000);
        timer.unref?.();
    });
};

startServer().catch((error) => {
    console.error("Server startup failed; HTTP server was not started:", error);
    process.exit(1);
});

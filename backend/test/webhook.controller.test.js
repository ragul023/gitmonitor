const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const eventDispatcher = require("../src/services/eventdispatcher.service");
const { processWebhook } = require("../src/controllers/webhook.controller");

const createResponse = () => {
    const response = {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        },
    };
    return response;
};

test("webhook rejects missing delivery IDs and invalid signatures", async (t) => {
    const originalSecret = process.env.GITHUB_WEBHOOK_SECRET;
    const originalDispatch = eventDispatcher.dispatch;
    let dispatchCount = 0;

    t.after(() => {
        if (originalSecret === undefined) {
            delete process.env.GITHUB_WEBHOOK_SECRET;
        } else {
            process.env.GITHUB_WEBHOOK_SECRET = originalSecret;
        }
        eventDispatcher.dispatch = originalDispatch;
    });

    process.env.GITHUB_WEBHOOK_SECRET = "test-webhook-secret";
    eventDispatcher.dispatch = async () => {
        dispatchCount += 1;
        return { _id: "event-id" };
    };

    const rawBody = Buffer.from('{"action":"opened"}');
    const signature = `sha256=${crypto
        .createHmac("sha256", process.env.GITHUB_WEBHOOK_SECRET)
        .update(rawBody)
        .digest("hex")}`;
    const baseRequest = {
        headers: {
            "x-github-event": "issues",
            "x-github-delivery": "delivery-id",
            "x-hub-signature-256": signature,
        },
        body: { action: "opened" },
        rawBody,
    };

    const missingDeliveryResponse = createResponse();
    await processWebhook(
        {
            ...baseRequest,
            headers: { ...baseRequest.headers, "x-github-delivery": undefined },
        },
        missingDeliveryResponse
    );
    assert.equal(missingDeliveryResponse.statusCode, 400);

    const invalidSignatureResponse = createResponse();
    await processWebhook(
        {
            ...baseRequest,
            headers: { ...baseRequest.headers, "x-hub-signature-256": "sha256=invalid" },
        },
        invalidSignatureResponse
    );
    assert.equal(invalidSignatureResponse.statusCode, 401);
    assert.equal(dispatchCount, 0);

    const validResponse = createResponse();
    await processWebhook(baseRequest, validResponse);
    assert.equal(validResponse.statusCode, 200);
    assert.equal(dispatchCount, 1);
});

test("verified webhooks emit a single metadata record without headers, payload or errors", async (t) => {
    const originalSecret = process.env.GITHUB_WEBHOOK_SECRET;
    t.after(() => {
        if (originalSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
        else process.env.GITHUB_WEBHOOK_SECRET = originalSecret;
    });
    process.env.GITHUB_WEBHOOK_SECRET = "local-test-secret";
    const body = { repository: { id: 100 }, privateField: "private payload" };
    const rawBody = Buffer.from(JSON.stringify(body));
    const signature = crypto.createHmac("sha256", process.env.GITHUB_WEBHOOK_SECRET)
        .update(rawBody).digest("hex");
    const deliveryId = "a4e4cf80-4979-42a6-bce1-283918ab32fa";
    const headers = {
        "x-github-event": "issues",
        "x-github-delivery": deliveryId,
        "x-hub-signature-256": "sha256=" + signature,
        authorization: "Bearer private-header",
    };
    const messages = [];
    for (const method of ["log", "warn", "error"]) {
        t.mock.method(console, method, (...args) => messages.push(args));
    }
    const repositoryId = "0123456789abcdef01234567";
    const dispatch = t.mock.method(eventDispatcher, "dispatch", async () => ({ repositoryId }));
    const context = { source: "webhook", eventType: "issues", deliveryId, githubRepositoryId: 100 };

    await processWebhook({ headers, body, rawBody }, createResponse());
    dispatch.mock.mockImplementation(async () => null);
    await processWebhook({ headers, body, rawBody }, createResponse());
    dispatch.mock.mockImplementation(async () => { throw new Error("private error"); });
    await processWebhook({ headers, body, rawBody }, createResponse());

    assert.equal(messages.length, 3);
    const entries = messages.map((args) => {
        assert.equal(args.length, 1);
        return JSON.parse(args[0]);
    });
    assert.deepEqual(entries, [
        { ...context, outcome: "processed", repositoryId },
        { ...context, outcome: "ignored" },
        { ...context, outcome: "failed" },
    ]);
});

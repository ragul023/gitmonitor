const test = require("node:test");
const assert = require("node:assert/strict");
const { logOperation } = require("../src/services/structuredLog.service");

test("background failures log correlation fields without raw errors or malformed metadata", (t) => {
    const sink = t.mock.method(console, "error", () => {});
    const id = "0123456789abcdef01234567";
    logOperation("webhook_redelivery", "failed", {
        repositoryId: { toHexString: () => id },
        deliveryId: "not a delivery GUID",
        eventType: "push\nprivate data",
        status: 503,
        headers: { authorization: "private" },
        error: new Error("private"),
    });

    const [call] = sink.mock.calls;
    assert.equal(call.arguments.length, 1);
    assert.deepEqual(JSON.parse(call.arguments[0]), {
        source: "webhook_redelivery", outcome: "failed", repositoryId: id, status: 503,
    });
});

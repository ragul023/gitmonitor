const test = require("node:test");
const assert = require("node:assert/strict");

const Event = require("../src/models/Events.models");
const GitHubActor = require("../src/models/GitHubActor.model");
const Repository = require("../src/models/Repository.model");
const pullHandler = require("../src/handlers/pull.Handler");
const issueHandler = require("../src/handlers/issue.Handler");
const {
    findMonitoredRepository,
    upsertGitHubActor,
} = require("../src/services/webhookIdentity.service");

test("issue and pull request deliveries upsert by GitHub delivery ID", async (t) => {
    const originals = {
        repositoryFindOne: Repository.findOne,
        actorFindOneAndUpdate: GitHubActor.findOneAndUpdate,
        eventFindOneAndUpdate: Event.findOneAndUpdate,
    };

    t.after(() => {
        Repository.findOne = originals.repositoryFindOne;
        GitHubActor.findOneAndUpdate = originals.actorFindOneAndUpdate;
        Event.findOneAndUpdate = originals.eventFindOneAndUpdate;
    });

    const repository = { _id: "repository-id" };
    const actor = { _id: "actor-id" };
    const savedEvent = { _id: "event-id" };
    const deliveries = [];

    Repository.findOne = async () => repository;
    GitHubActor.findOneAndUpdate = async () => actor;
    Event.findOneAndUpdate = async (filter, update, options) => {
        deliveries.push({ filter, update, options });
        return savedEvent;
    };

    const cases = [
        {
            handler: pullHandler,
            eventType: "pull_request",
            payload: {
                repository: { id: 123, full_name: "owner/repo" },
                sender: { id: 77, login: "contributor" },
                action: "opened",
                pull_request: {
                    number: 42,
                    title: "Add feature",
                    body: "Closes #12",
                    state: "open",
                    user: { login: "pr-author" },
                    head: { ref: "contributor/feature" },
                    base: { ref: "main" },
                },
            },
        },
        {
            handler: issueHandler,
            eventType: "issues",
            payload: {
                repository: { id: 123, full_name: "owner/repo" },
                sender: { id: 77, login: "contributor" },
                action: "opened",
                issue: { number: 12, title: "Found a bug", state: "open" },
            },
        },
    ];

    for (const { handler, eventType, payload } of cases) {
        const first = await handler(payload, "delivery-id");
        const retry = await handler(payload, "delivery-id");

        assert.equal(first, savedEvent);
        assert.equal(retry, savedEvent);
        assert.deepEqual(deliveries.at(-1).filter, { deliveryId: "delivery-id" });
        assert.equal(deliveries.at(-1).update.$setOnInsert.eventType, eventType);
        assert.equal(deliveries.at(-1).options.upsert, true);
        assert.equal(deliveries.at(-1).options.new, true);
        if (eventType === "pull_request") {
            const pullRequestEvent = deliveries.at(-1).update.$setOnInsert;
            assert.equal(pullRequestEvent.branch, "contributor/feature");
            assert.equal(pullRequestEvent.baseBranch, "main");
            assert.equal(pullRequestEvent.pullRequestAuthor, "pr-author");
            assert.equal(pullRequestEvent.bodySnippet, "Closes #12");
        }
    }

    assert.equal(deliveries.length, 4);
});

const stubModels = (t, { repository = { _id: "repository-id" } } = {}) => {
    const originals = {
        repositoryFindOne: Repository.findOne,
        actorFindOneAndUpdate: GitHubActor.findOneAndUpdate,
        eventFindOneAndUpdate: Event.findOneAndUpdate,
    };
    t.after(() => {
        Repository.findOne = originals.repositoryFindOne;
        GitHubActor.findOneAndUpdate = originals.actorFindOneAndUpdate;
        Event.findOneAndUpdate = originals.eventFindOneAndUpdate;
    });

    const calls = { events: [], actors: [], repositoryQueries: [] };
    Repository.findOne = async (query) => {
        calls.repositoryQueries.push(query);
        return repository;
    };
    GitHubActor.findOneAndUpdate = async (...args) => {
        calls.actors.push(args);
        return { _id: "actor-id" };
    };
    Event.findOneAndUpdate = async (filter, update, options) => {
        calls.events.push({ filter, update, options });
        return { _id: "event-id" };
    };
    return calls;
};

const issuePayload = (issue = {}, extra = {}) => ({
    repository: { id: 123, full_name: "owner/repo" },
    sender: { id: 77, login: "contributor" },
    action: "opened",
    issue: { number: 12, title: "Found a bug", state: "open", ...issue },
    ...extra,
});

const pullPayload = (pull = {}, extra = {}) => ({
    repository: { id: 123, full_name: "owner/repo" },
    sender: { id: 77, login: "contributor" },
    action: "opened",
    pull_request: { number: 42, title: "Add feature", state: "open", ...pull },
    ...extra,
});

const handlerCases = [
    { name: "issue", handler: issueHandler, payload: issuePayload, bodyKey: (body) => ({ body }) },
    { name: "pull request", handler: pullHandler, payload: pullPayload, bodyKey: (body) => ({ body }) },
];

for (const { name, handler, payload, bodyKey } of handlerCases) {
    test(`${name} handler stores trimmed body as bodySnippet`, async (t) => {
        const calls = stubModels(t);

        await handler(payload(bodyKey("  Steps to reproduce  \n")), "delivery-1");

        assert.equal(calls.events[0].update.$setOnInsert.bodySnippet, "Steps to reproduce");
    });

    test(`${name} handler truncates bodySnippet at 1000 characters`, async (t) => {
        const calls = stubModels(t);

        await handler(payload(bodyKey("a".repeat(1500))), "delivery-1");

        const { bodySnippet } = calls.events[0].update.$setOnInsert;
        assert.equal(bodySnippet.length, 1000);
        assert.equal(bodySnippet, "a".repeat(1000));
    });

    test(`${name} handler omits bodySnippet for missing, blank, or non-string bodies`, async (t) => {
        const calls = stubModels(t);

        for (const body of [undefined, null, "", "   \n\t", 42]) {
            await handler(payload(bodyKey(body)), "delivery-1");
        }

        assert.equal(calls.events.length, 5);
        for (const { update } of calls.events) {
            assert.equal("bodySnippet" in update.$setOnInsert, false);
        }
    });

    test(`${name} handler returns null for unmonitored repositories without writing events`, async (t) => {
        const calls = stubModels(t, { repository: null });

        const result = await handler(payload(), "delivery-1");

        assert.equal(result, null);
        assert.equal(calls.events.length, 0);
        assert.equal(calls.actors.length, 0);
    });

    test(`${name} handler saves the event with no actor when sender is null or has no id`, async (t) => {
        const calls = stubModels(t);

        for (const sender of [null, {}, { login: "ghost" }]) {
            const result = await handler(payload({}, { sender }), "delivery-1");
            assert.deepEqual(result, { _id: "event-id" });
        }

        assert.equal(calls.actors.length, 0);
        assert.equal(calls.events.length, 3);
        for (const { update } of calls.events) {
            assert.equal(update.$setOnInsert.actorId, undefined);
        }
    });

    test(`${name} handler rejects payloads with an invalid repository id`, async (t) => {
        const calls = stubModels(t);

        for (const repository of [{ full_name: "owner/repo" }, { id: "123" }, { id: 0 }, { id: -5 }, { id: 1.5 }, null]) {
            await assert.rejects(
                () => handler(payload({}, { repository }), "delivery-1"),
                /no valid repository ID/
            );
        }

        assert.equal(calls.repositoryQueries.length, 0);
        assert.equal(calls.events.length, 0);
    });
}

test("findMonitoredRepository only matches monitored repositories owned by a user", async (t) => {
    const calls = stubModels(t);

    await findMonitoredRepository({ id: 123 });

    assert.deepEqual(calls.repositoryQueries[0], {
        githubId: 123,
        userId: { $exists: true, $ne: null },
        monitoringEnabled: { $ne: false },
    });
});

test("upsertGitHubActor returns null for invalid sender ids", async (t) => {
    const calls = stubModels(t);

    for (const sender of [null, undefined, {}, { id: "77" }, { id: 0 }, { id: -1 }, { id: 1.5 }]) {
        assert.equal(await upsertGitHubActor(sender), null);
    }

    assert.equal(calls.actors.length, 0);
});

test("upsertGitHubActor only sets string profile fields", async (t) => {
    const calls = stubModels(t);

    await upsertGitHubActor({
        id: 77,
        login: "contributor",
        avatar_url: 123,
        html_url: "https://github.com/contributor",
    });

    const [filter, update, options] = calls.actors[0];
    assert.deepEqual(filter, { githubId: 77 });
    assert.deepEqual(update.$set, {
        username: "contributor",
        profileUrl: "https://github.com/contributor",
    });
    assert.deepEqual(update.$setOnInsert, { githubId: 77 });
    assert.equal(options.upsert, true);
});

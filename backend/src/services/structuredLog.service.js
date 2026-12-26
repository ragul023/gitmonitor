// Only serialize correlation fields. Requests, payloads and error messages can
// contain private data and should never be passed through to the log sink.
const deliveryPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const eventPattern = /^[a-z]+(?:_[a-z]+)*$/;

const logOperation = (source, outcome, {
    deliveryId, eventType, repositoryId, githubRepositoryId, recovered, redelivered, status,
} = {}) => {
    const record = { source, outcome };
    if (typeof deliveryId === "string" && deliveryPattern.test(deliveryId)) {
        record.deliveryId = deliveryId;
    }
    if (typeof eventType === "string" && eventType.length <= 64 && eventPattern.test(eventType)) {
        record.eventType = eventType;
    }
    const id = typeof repositoryId === "string" ? repositoryId : repositoryId?.toHexString?.();
    if (typeof id === "string" && /^[a-f0-9]{24}$/i.test(id)) {
        record.repositoryId = id;
    }
    if (Number.isSafeInteger(githubRepositoryId)) record.githubRepositoryId = githubRepositoryId;
    if (Number.isSafeInteger(recovered)) record.recovered = recovered;
    if (Number.isSafeInteger(redelivered)) record.redelivered = redelivered;
    if (Number.isSafeInteger(status)) record.status = status;

    const write = outcome === "failed" ? console.error
        : outcome === "skipped" ? console.warn : console.log;
    write(JSON.stringify(record));
};

module.exports = { logOperation };

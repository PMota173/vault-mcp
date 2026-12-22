**Situation**
Payment webhooks from our provider were sometimes delivered twice, and we charged ~30 customers twice a month.

**Task**
Make webhook processing exactly-once from the business's point of view.

**Action**
Built a relay in Go that verifies HMAC signatures, stores an idempotency key per event in Redis with a TTL, and retries downstream delivery with exponential backoff and a dead-letter queue.

**Result**
Zero duplicate charges in the six months since launch. See [[Projects/Webhook relay]].

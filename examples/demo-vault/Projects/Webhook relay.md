---
tags: [project/webhook-relay, go]
type: project
status: done
created: 2025-10-10
---
# Webhook relay

Receives third-party webhooks, verifies HMAC signatures, de-duplicates with an idempotency key in Redis and retries delivery with exponential backoff.

Result: zero duplicate charges after launch, down from ~30 a month. Written up for interviews in [[Work/STAR - Webhook relay]].

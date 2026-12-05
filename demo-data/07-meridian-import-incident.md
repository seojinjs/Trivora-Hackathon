---
title: Meridian duplicate inventory import incident
project: Meridian
date: 2026-05-14
type: Incident report
---

# Meridian duplicate inventory import incident

Meridian imported a supplier inventory file twice after a network timeout. The first import had committed its rows, but the client did not receive a success response. A retry created 1,240 duplicate inventory records because the import endpoint treated every retry as a new job.

## Decision

The Meridian team decided to require an idempotency key for every inventory import request. The server stores the key with the import result and returns the original result for a repeated request. It also checks supplier ID plus supplier row ID before writing a record. The reason was to make retries safe after uncertain network failures.

## Outcome and limits

The team replayed the same sample file three times in staging and observed one set of inventory records. This does not prove every duplicate path is eliminated; future import workflows should also test partial failures and changed supplier row IDs.

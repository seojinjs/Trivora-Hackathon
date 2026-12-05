---
title: Atlas peak login latency incident
project: Atlas
date: 2026-04-18
type: Incident report
---

# Atlas peak login latency incident

During a launch rehearsal, 600 users signed in within ten minutes. P95 login latency reached 940 ms. Traces showed repeated session lookups against the primary database. The database was healthy overall, but identical reads were being repeated for active sessions.

## Options considered

The team considered increasing database capacity and adding a short-lived cache. Scaling the database would raise cost while leaving redundant lookups in place. A Redis session cache would remove most repeated reads, but required reliable invalidation.

## Decision and reason

Maya Chen approved a short-lived Redis cache for session lookups instead of scaling the database. The reason was to remove redundant reads at the source of the latency. The team required cache invalidation on logout and a five-minute maximum lifetime.

## Observed outcome

The follow-up 600-user load test measured P95 login latency at 180 ms. This result was observed in Atlas's test environment; another project should validate it under its own traffic and session requirements.

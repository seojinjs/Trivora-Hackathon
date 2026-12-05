---
title: Atlas authentication architecture decision
project: Atlas
date: 2026-01-28
type: Decision
---

# Atlas authentication architecture decision

## Context

The first release of Atlas expected fewer than 100 concurrent sign-ins. The team needed a simple session architecture that could be delivered quickly and monitored clearly.

## Decision

We decided to read session state directly from the primary database for the first release. Maya Chen approved the choice because the expected traffic was low and adding a cache would introduce invalidation complexity before it was needed.

## Review trigger

Review this decision if P95 login latency exceeds 300 ms or concurrent sign-ins exceed 400. The decision is provisional and should not be treated as a permanent performance recommendation.

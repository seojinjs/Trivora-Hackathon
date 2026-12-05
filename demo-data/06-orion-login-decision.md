---
title: Orion login performance decision and validation
project: Orion
date: 2026-10-29
type: Decision report
---

# Orion login performance decision and validation

The 500-user load test confirmed that repeated session reads were the main source of login delay. The team reviewed the Atlas incident report and Vega's cache retrospective before choosing a change.

## Decision

Priya Rao approved a short-lived session cache for Orion, with explicit invalidation on logout and on account role changes. The team chose this option because the Atlas test showed that removing redundant reads could address latency, while Vega's retrospective documented a permission consistency risk that Orion must avoid.

## Validation

In Orion's staging test with 500 concurrent sign-ins, P95 login latency fell from 820 ms to 230 ms. Role-change and logout tests passed in staging. The team recorded this as a staging result, not a production outcome. Monitoring was added for cache hit rate, permission mismatches, and login latency after release.

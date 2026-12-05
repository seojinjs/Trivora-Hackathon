---
title: Orion login performance issue
project: Orion
date: 2026-10-26
type: Issue
---

# Orion login performance issue

The latest 500-user load test shows P95 login latency of 820 ms. Traces show repeated session lookups against the primary database during bursts of concurrent sign-ins. The team is considering how to reduce repeated reads before the next release.

Orion also supports frequent account role changes. Any proposed session cache must preserve correct permissions after a role update and after logout. The team wants to know whether earlier projects solved a similar performance problem and whether they documented risks.

No final implementation decision has been made for Orion yet.

---
title: Beacon import retry decision
project: Beacon
date: 2026-11-07
type: Decision report
---

# Beacon import retry decision

The Beacon team inspected job logs and database rows. Both retries wrote records, confirming that the duplicates were stored rather than caused only by the display query. The team reviewed Meridian's earlier import incident and its staging results.

## Decision

Beacon decided to add an idempotency key to import requests and a supplier row uniqueness check. The reason was to make a retry return the prior job result after a timeout and prevent duplicate writes when a request is repeated.

## Validation plan

Before release, Beacon will test repeated requests, partial imports, and a supplier file whose row IDs change between runs. This document records a planned validation, not a measured production outcome.

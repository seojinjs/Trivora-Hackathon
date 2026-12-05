---
title: Vega session cache retrospective
project: Vega
date: 2026-08-06
type: Retrospective
---

# Vega session cache retrospective

Vega introduced a session cache to reduce repeated reads. Read latency improved, but a user whose role changed could retain old permissions for several minutes. The cache was invalidated on logout, but not when account roles changed.

## Decision

The Vega team decided to invalidate cached sessions whenever account roles change and to keep a short time-to-live as a second safeguard. The reason was to prevent stale authorization data from being served after a role update.

## Lesson for other projects

Session caching can help with read-heavy authentication flows, but teams must test logout, role updates, and permission revocation. A performance improvement should not be presented as safe until these consistency cases pass. Vega's result does not prove every cache implementation has the same failure.

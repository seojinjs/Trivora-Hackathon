---
title: Beacon repeated inventory rows after retry
project: Beacon
date: 2026-11-03
type: Issue
---

# Beacon repeated inventory rows after retry

Beacon's supplier import job timed out while the user interface waited for a response. The operator retried the same CSV file. The inventory screen now shows duplicate rows for several supplier items, but the team has not yet determined whether both jobs wrote data or whether the display query duplicated results.

The team needs a safe retry design and a way to distinguish duplicate storage from duplicate display. No implementation decision has been made. A past import incident in another project may provide a useful lesson, but Beacon's database traces should be checked before applying a fix.

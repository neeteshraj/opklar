# 012: Identifiers are called Opklar too, and the former names still work

**Status:** accepted. Supersedes the last decision of [ADR 011](011-named-opklar.md).

## Context

ADR 011 renamed only the words people read. Settings, browser scripts, the Helm chart, the image, the protobuf package, the database, headers and cookies kept the first name, `oriel`. Every page with a command on it had to explain a second name, and no version had been published yet, so the change would never be cheaper.

What is already set up must not break. Pages load the scripts by address, collectors and apps hold keys and headers, and an installation finds its data by the names of its volumes and its database.

## Decision

- Everything is called `opklar`: the `OPKLAR_*` settings, `opklar-replay.js` and `window.opklar`, the chart, the image, the protobuf package, the `x-opklar-project` header, cookies, new API keys, Opklar's own metrics, and the repository.
- **The former names are accepted, with no end date.** In the services, `formerly()` in [names.ts](../../services/shared/names.ts) gives the name something had, and is asked where a name from outside is read. The image is not: it is `ghcr.io/neeteshraj/opklar` only, since no Oriel version ever had its image published.
- **Data stays where it is.** The schema has no database name in it: setup and the services use the one `CLICKHOUSE_URL` names, and the worker's consumer groups are called after it, so an installation reads on where it stopped. The compose file is a project called `oriel` when `.env` has the former settings, with its volumes. The chart keeps the names of a release that is there.
- **What must match across an upgrade keeps the former name:** the incident keys PagerDuty and Opsgenie get (`oriel-<rule id>`), because an incident opened before the upgrade is closed after it, and the ids of shifts in the on-call calendar feed. The recording script still sends `application/x-oriel-replay`: a page may have it before the ingestion API is replaced. Where only an installation from then needs it, `installedAs()` tells one by its database: PagerDuty's routing rules there go by the source `oriel`.
- ADRs 001 to 011, the notes of 0.6.0 and the tags are history, and say Oriel.

## Consequences

- An installation made with the installer or the chart upgrades in place. Around it nothing has to change, except where Opklar's own telemetry is sent elsewhere: its metrics and span attributes arrive there as `opklar.*`. The repository's own compose file, meant for development, starts a new stack. A server is upgraded before its probe agents: an older one does not know them by the new name.
- A setting is read through `setting()`, not `process.env`, or its former name is forgotten.
- Renaming the settings in an existing `.env` starts a new, empty stack beside the old one. The documentation says to leave them, and setup refuses the self key by both names.

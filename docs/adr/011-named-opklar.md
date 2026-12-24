# 011: The product is called Opklar

**Status:** accepted. Its last decision is superseded by [ADR 012](012-identifiers-renamed.md): identifiers are called Opklar too.

## Context

The product was named Oriel in [ADR 006](006-observability-platform.md), after a bay window. Neither the name nor its logo, a letter O drawn in the bars of a trace, said what the product is for, and the website built around them did not fit either.

The product does one thing above all others: when something breaks, it shows why.

## Decision

- The product is called **Opklar**, from the Danish *opklare*: to clear something up, as a detective clears up a case. On 23 December 2026 the .com, .dev and .app addresses, the npm name and the GitHub account were free, and a web search found no other software with the name. That is not a trademark clearance, which is still to be done before a public launch.
- The logo is ∵, the sign for "because", made of the three lights of a window: red, amber and green. They are the only colours of the brand, and in it they always mean broken, watch it, and working.
- The console's accent is ink: black on light, white on dark. Colour in the console means a state or a series. Violet and five other accents can still be chosen in Preferences.
- Only words people read were renamed. Identifiers keep the first name, `oriel`: settings (`ORIEL_*`), the browser scripts and their attributes, the Helm chart, the image, the protobuf package, the ClickHouse database, headers, cookies and this repository.

## Consequences

- Nothing that runs today has to change.
- People meet two names: the documentation, the README and the FAQ say why. Renaming the identifiers, with the old ones still accepted, is a change of its own and is best made before the first public release.

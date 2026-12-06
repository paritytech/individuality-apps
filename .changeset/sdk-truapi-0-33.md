---
"@jollity/worker": minor
"@jollity/app": patch
"@humanity/app": patch
---

Moves the workspace to `@parity/truapi` 0.33.0 and `@parity/product-sdk` 0.48.0-dev.537.2. The host makes room ids from this version, so the Jollity worker registers its room by its own name and uses the id the host answers.

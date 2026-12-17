# @humanity/app

## 0.28.0

- **Card looks:** every standing has its own designed card, drawn the same way by the Pocket materials card, the Pocket flat card and the app's own card. Before membership the card is printed: a device card carries only the name and QR code, and a candidate's "Polkadot" print darkens as their score climbs, along a continuous progress line. A member's card is embossed in a metal that ranks their tenure, the games they attended while recognised (one a week in production): four silvers from Fresh to Familiar, three dark silvers from Reliable to Enduring, and black for Veteran after a year. Caution adds an edge tab, and a suspended card is punched and has its corner cut. The app's card is the same material in WebGL, with a CSS fallback (#303).
- **Chain:** the card reads participant and player records in both the 3_006_000 and 3_007_000 runtime shapes, so it works on Previewnet's new runtime and keeps working when paseo-next-v2 upgrades; `npm run humanity:chain:compat` lists the entries a runtime upgrade changed (#306).

## 0.27.0

- **Pocket card:** the materials card no longer has the glossy 3D edge; a hairline bevel catches the light instead. Its name and status are set in Inter, the font the flat card's text is drawn in, with the status at the flat card's size, and the name back at 21 in Inter Medium (#291, #292).

## 0.26.0

- **Pocket card:** until the card is ready it shows a blueprint (a drafting sheet of the card) instead of a flat card that looked broken; a reset device no longer shows the last person's card. Where the host draws no materials, the flat card now follows the materials' layout and colours. A candidate's progress stripe sits under the status word, and the whole "Polkadot" wordmark runs off the card's edge (#281).
- **Chain:** Humanity follows the chains the host serves rather than its built-in genesis, so a chain reset no longer needs a new build (#282).

## 0.25.0

The first release since 0.24.0 went out, so it carries everything Humanity gained on `main` since then.

- **Pocket card:** where the Polkadot app draws materials, the card becomes a physical card lit by the phone's tilt: frosted plastic for Devicehood, smoky plastic for a candidate, emerald glass for a member. Every other host keeps the flat card (#235). The face no longer carries an Effect node (#16).
- **Game sign-up:** returning players are registered when Humanity opens (#237), and a refused reminder prompt opens the notification settings (#260). Sign-up no longer signs twice from one tap, keeps "you're in" after a failed read, and reports and confirms the draw tickets of a card sign-up (#77, #120, #138, #199).
- **Card:** a same-day game reads Today and a next-day game Tomorrow (#134), and a scored game shows at best before finality catches up (#135).
- **Names and prizes:** a valid name link survives a failed or unowned read (#171, #220), the name link is signed on the chain the client reads (#26), and a refused prize claim is read again after a failed read (#239).
- **Daily Dollar:** scratches made in Humanity reach Jollity's chat card (#17).
- **Chain:** the correct People descriptor on Paseo (#84), the 3_005_000 and 3_006_000 runtimes (#15, #83), and a timeout on the People client (#219).
- **Telemetry:** Sentry is tagged with the username and the host session, and times the Pocket tap to card (#6, #71).
- **Grants:** the release name's trusted products (Jollity, its staging name, and Back Me Up) went live through manifest-only releases in November and December; this release keeps them.

## 0.24.0

Initial public release.

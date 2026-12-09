# @humanity/app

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

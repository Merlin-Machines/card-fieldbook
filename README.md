# Fieldbook

A Pokémon card collection and deck notebook that runs in a phone or computer browser. It starts empty, and each person's cards stay on their own device.

Plain files with no build step, server, keys or accounts. Open `index.html` from any web host.

Card details, pictures and prices come from [TCGdex](https://tcgdex.dev), a free public database. For personal, non-commercial use. Not made or endorsed by Nintendo or The Pokémon Company.

Photos: the app can read a card from a picture. It happens on the device, the picture is never sent anywhere, and a card is saved only after you pick the match. `ocr/` holds Tesseract.js 7.0.0 and its English data (Apache 2.0). `names.js` uses the list from sindresorhus/pokemon (MIT).

# Third-party assets

| Asset | Author | Licence | Location |
|---|---|---|---|
| "Cburnett" chess pieces (12 SVGs, recoloured at render time) | Colin M.L. Burnett | Triple licence GPLv2+ / BSD-3-Clause / GFDL; used under BSD-3-Clause | `src/ui/art/cburnett.ts` |
| Fairy-Stockfish, WebAssembly build (`fairy-stockfish-nnue.wasm` npm package 1.1.12) | Fabian Fichter and the Stockfish developers | GPL-3.0 | `node_modules/fairy-stockfish-nnue.wasm/`, shipped as `dist/renderer/engines/fairy/` |
| Stockfish 19 lite, WebAssembly build (`stockfish` npm package 19.0.1, stockfish.js by Chess.com/N. Rugg) | The Stockfish developers; Chess.com, LLC | GPL-3.0 | `node_modules/stockfish/bin/stockfish-19-lite-single.*`, shipped as `dist/renderer/engines/` |

Stockfish and Fairy-Stockfish are distributed under the GNU General Public License v3; their
sources are available at https://github.com/official-stockfish/Stockfish,
https://github.com/nmrugg/stockfish.js and https://github.com/fairy-stockfish/fairy-stockfish.wasm. It runs
as a separate program (UCI over a Web Worker), unmodified. Distributing the application with the
bundled engine binary requires complying with GPL-3 for that component (providing its source and
licence).

BSD-3-Clause notice for the Cburnett pieces: Copyright (c) Colin M.L. Burnett. Redistribution
and use in source and binary forms, with or without modification, are permitted provided that
the copyright notice, this list of conditions and the following disclaimer are retained; the
name of the author may not be used to endorse derived products without permission. THE
SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.

All other built-in art (board themes, letter tokens) and all sounds (WebAudio synthesis) are
original to this project.

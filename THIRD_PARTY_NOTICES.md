# Third-party notices

demotool's own code, shaders and assets are licensed under the GNU Affero General Public License v3.0 or later (see [LICENSE](LICENSE)). It is built on the open-source components listed below. Each one stays under its own license, and its copyright and license notices are kept. Their full license texts ship with each package (in `node_modules/<package>/` or the crate source) and are reproduced at the linked project pages.

All of these licenses are compatible with distributing demotool under AGPL-3.0.

## Bundled in the editor and/or exported players

| Component | License | Copyright | Project |
|---|---|---|---|
| three.js | MIT | © 2010-2026 three.js authors | https://github.com/mrdoob/three.js |
| Draco decoder (`public/draco/`, from three.js) | Apache-2.0 | © Google LLC | https://github.com/google/draco |
| Rapier (`@dimforge/rapier3d-compat`) | Apache-2.0 | © Dimforge EURL | https://rapier.rs |
| libopenmpt (via chiptune3) | BSD-3-Clause | © OpenMPT Project Developers and Contributors | https://lib.openmpt.org/libopenmpt/ |
| chiptune3 | MIT | © 2013-2024 The chiptune2.js and chiptune3 contributors | https://github.com/DrSnuggles/chiptune |
| opentype.js | MIT | © 2020 Frederik De Bleser | https://github.com/opentypejs/opentype.js |
| Orbitron font (`@fontsource/orbitron`) | SIL OFL-1.1 | © 2018 The Orbitron Project Authors | https://github.com/theleagueof/orbitron |
| React, React DOM | MIT | © Meta Platforms, Inc. and affiliates | https://github.com/facebook/react |
| React Flow (`@xyflow/react`) | MIT | © 2019-2025 webkid GmbH | https://github.com/xyflow/xyflow |
| CodeMirror (`codemirror`, `@codemirror/*`) | MIT | © 2018-2021 Marijn Haverbeke and others | https://codemirror.net |
| dockview (`dockview-react`) | MIT | © 2021 mathuo | https://github.com/mathuo/dockview |
| zustand | MIT | © 2019 Paul Henschel | https://github.com/pmndrs/zustand |
| immer | MIT | © 2017 Michel Weststrate | https://github.com/immerjs/immer |
| idb-keyval | Apache-2.0 | © 2016 Jake Archibald | https://github.com/jakearchibald/idb-keyval |
| JSZip | MIT (dual MIT / GPL-3.0-or-later; used under MIT) | © 2009-2016 Stuart Knightley and contributors | https://github.com/Stuk/jszip |
| Mediabunny | MPL-2.0 | © Vanilagy | https://github.com/Vanilagy/mediabunny |

Mediabunny is used unmodified under MPL-2.0. Its source files stay under MPL-2.0 and are available from the project page above.

## Native player shell (`player-shell/`)

| Component | License | Project |
|---|---|---|
| wry | MIT OR Apache-2.0 | https://github.com/tauri-apps/wry |
| tao | MIT OR Apache-2.0 | https://github.com/tauri-apps/tao |

Their transitive Rust crates are listed in `player-shell/Cargo.lock`. Each carries its own license in its crate source.

## Media

- `audio/slidendrive.mp3`, the showcase soundtrack, is included with the composer's permission for the Slide'n'Drive demo only. It is **not** covered by the AGPL or any other open license.

## Build-time only (not distributed)

Vite, TypeScript, Vitest, puppeteer-core, vite-plugin-singlefile and @vitejs/plugin-react are used only to build and test. They are not shipped in the editor or in exports.

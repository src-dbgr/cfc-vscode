# Licenses of what the extension bundles

The extension itself is under the MIT License ([`../LICENSE`](../LICENSE)). Each of its packages
contains the `cfc` executable of
[context-file-concat](https://github.com/src-dbgr/context-file-concat) for one platform. Two
licenses come with it:

| File                        | For                                                                      |
| --------------------------- | ------------------------------------------------------------------------ |
| `cfc-LICENSE`               | `cfc` itself (MIT)                                                       |
| `cl100k_base.vocab.LICENSE` | the vocabulary of the `cl100k_base` encoding that is compiled into `cfc` |

The copies here are for reading in the repository. They are those of the release that
[`cfc-binaries.json`](../cfc-binaries.json) pins, and the build holds them to that: whenever it
puts a `cfc` into `bin/` (`npm run fetch-cfc`, `npm run package`) it compares each copy with the
file in the release archive, line ends aside, and fails if one differs. After raising the pinned
version, such a failure means the release changed a license text; copy the new text from the
archive then.

A package does not use these copies: the build takes both files out of the release archive and
puts them beside the executable they belong to (`bin/LICENSE` and `bin/cl100k_base.vocab.LICENSE`
in the extension), so it always carries the licenses of exactly the binary it ships.

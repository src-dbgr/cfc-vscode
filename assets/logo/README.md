# The cfc logo

The source of the extension's icon: the logo of the cfc desktop application, a yellow lightning
"F" on a black squircle, copied unchanged from `assets/logo/` of
[cfc-intellij](https://github.com/src-dbgr/cfc-intellij), which has it from `assets/` of
[context-file-concat](https://github.com/src-dbgr/context-file-concat). Same owner, same license as
this repository (MIT).

| File                            | What                                    |
| ------------------------------- | --------------------------------------- |
| `flash_no_bg_squircle_logo.svg` | the logo on its black squircle, 500×500 |

`images/icon.png` (256×256, what the Marketplace shows; it takes no SVG) is that file rendered
with ImageMagick:

```sh
magick -background none -density 300 assets/logo/flash_no_bg_squircle_logo.svg -resize 256x256 -depth 8 -strip images/icon.png
```

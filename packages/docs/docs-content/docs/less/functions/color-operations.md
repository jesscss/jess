---
title: "Color Operations"
slug: "/functions/color-operations"
audiences:
  - less
origin: less
---
Color operations generally take parameters in the same units as the values they are changing, and percentages are handled as absolutes, so increasing a 10% value by 10% results in 20%. Set the option method parameter to relative for relative percentages. When using relative percentages increasing a 10% value by 10% results in 11%. Values are clamped to their allowed ranges; they do not wrap around. The result is written in the format of the color you pass: a hex color gives a hex color, and `hsl()` gives `hsl()`.

### saturate

> Increase the saturation of a color in the HSL color space by an absolute amount.

Parameters:

* `color`: A color object.
* `amount`: A percentage 0-100%.
* `method`: Optional, set to `relative` for the adjustment to be relative to the current value.

Returns: `color`

Example: `saturate(hsl(90, 80%, 50%), 20%)`

Output: `hsl(90, 100%, 50%)`

<span class="swatch" style="background:#80e619;color:#000000">#80e619</span> ➜ <span class="swatch" style="background:#80ff00;color:#000000">#80ff00</span>

### desaturate

> Decrease the saturation of a color in the HSL color space by an absolute amount.

Parameters:

* `color`: A color object.
* `amount`: A percentage 0-100%.
* `method`: Optional, set to `relative` for the adjustment to be relative to the current value.

Returns: `color`

Example: `desaturate(hsl(90, 80%, 50%), 20%)`

Output: `hsl(90, 60%, 50%)`

<span class="swatch" style="background:#80e619;color:#000000">#80e619</span> ➜ <span class="swatch" style="background:#80cc33;color:#000000">#80cc33</span>

### lighten

> Increase the lightness of a color in the HSL color space by an absolute amount.

Parameters:

* `color`: A color object.
* `amount`: A percentage 0-100%.
* `method`: Optional, set to `relative` for the adjustment to be relative to the current value.

Returns: `color`

Example: `lighten(hsl(90, 80%, 50%), 20%)`

Output: `hsl(90, 80%, 70%)`

<span class="swatch" style="background:#80e619;color:#000000">#80e619</span> ➜ <span class="swatch" style="background:#b3f075;color:#000000">#b3f075</span>

### darken

> Decrease the lightness of a color in the HSL color space by an absolute amount.

Parameters:

* `color`: A color object.
* `amount`: A percentage 0-100%.
* `method`: Optional, set to `relative` for the adjustment to be relative to the current value.

Returns: `color`

Example: `darken(hsl(90, 80%, 50%), 20%)`

Output: `hsl(90, 80%, 30%)`

<span class="swatch" style="background:#80e619;color:#000000">#80e619</span> ➜ <span class="swatch" style="background:#4d8a0f;color:#000000">#4d8a0f</span>

### fadein

> Decrease the transparency (or increase the opacity) of a color, making it more opaque.

Has no effect on opaque colors. To fade in the other direction use `fadeout`.

Parameters:

* `color`: A color object.
* `amount`: A percentage 0-100%.
* `method`: Optional, set to `relative` for the adjustment to be relative to the current value.

Returns: `color`

Example: `fadein(hsla(90, 90%, 50%, 0.5), 10%)`

Output: `rgba(128, 242, 13, 0.6) // hsla(90, 90%, 50%, 0.6)`


### fadeout

> Increase the transparency (or decrease the opacity) of a color, making it less opaque. To fade in the other direction use `fadein`.

Parameters:

* `color`: A color object.
* `amount`: A percentage 0-100%.
* `method`: Optional, set to `relative` for the adjustment to be relative to the current value.

Returns: `color`

Example: `fadeout(hsla(90, 90%, 50%, 0.5), 10%)`

Output: `rgba(128, 242, 13, 0.4) // hsla(90, 90%, 50%, 0.4)`


### fade

> Set the absolute opacity of a color. Can be applied to colors whether they already have an opacity value or not.

Parameters:

* `color`: A color object.
* `amount`: A percentage 0-100%.

Returns: `color`

Example: `fade(hsl(90, 90%, 50%), 10%)`

Output: `rgba(128, 242, 13, 0.1) //hsla(90, 90%, 50%, 0.1)`


### spin

> Rotate the hue angle of a color in either direction.

While the angle range is 0-360, it applies a mod 360 operation, so you can pass in much larger (or negative) values and they will wrap around e.g. angles of 360 and 720 will produce the same result. A grey has no hue, so spinning one changes nothing. Saturate it first. Don't do this:

```less
@c: saturate(spin(#aaaaaa, 10), 10%);
```

Do this instead:

```less
@c: spin(saturate(#aaaaaa, 10%), 10);
```

Parameters:

* `color`: A color object.
* `angle`: A number of degrees to rotate (+ or -).

Returns: `color`

Example:

```less
spin(hsl(10, 90%, 50%), 30)
spin(hsl(10, 90%, 50%), -30)
```

Output:

```css
hsl(40, 90%, 50%)
hsl(340, 90%, 50%)
```

<span class="swatch" style="background:#f2330d;color:#000000">#f2330d</span> ➜ <span class="swatch" style="background:#f2a60d;color:#000000">#f2a60d</span>

<span class="swatch" style="background:#f2330d;color:#000000">#f2330d</span> ➜ <span class="swatch" style="background:#f20d59;color:#000000">#f20d59</span>

### mix

> Mix two colors together in variable proportion, as CSS `color-mix(in srgb, …)` does.

The more transparent a color is, the less it adds to the mix.

Parameters:

* `color1`: A color object.
* `color2`: A color object.
* `weight`: Optional, a percentage balance point between the two colors, defaults to 50%.

Returns: `color`

Example:

```less
mix(#ff0000, #0000ff, 50%)
mix(rgba(100,0,0,1.0), rgba(0,100,0,0.5), 50%)
```

Output:

```css
#800080
rgba(67, 33, 0, 0.75)
```

<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span> + <span class="swatch" style="background:#0000ff;color:#ffffff">#0000ff</span> ➜ <span class="swatch" style="background:#800080;color:#ffffff">#800080</span>

### tint

> Mix color with white in variable proportion. It is the same as calling ``mix(#ffffff, @color, @weight)``

Parameters:

* `color`: A color object.
* `weight`: Optional, a percentage balance point between color and white, defaults to 50%.

Returns: `color`

Example:

```less
no-alpha: tint(#007fff, 50%); 
with-alpha: tint(rgba(00,0,255,0.5), 50%); 
```

Output:

```css
no-alpha: #80bfff;
with-alpha: rgba(170, 170, 255, 0.75);
```

<span class="swatch" style="background:#007fff;color:#ffffff">#007fff</span> ➜ <span class="swatch" style="background:#80bfff;color:#000000">#80bfff</span>

### shade

> Mix color with black in variable proportion. It is the same as calling ``mix(#000000, @color, @weight)``

Parameters:

* `color`: A color object.
* `weight`: Optional, a percentage balance point between color and black, defaults to 50%.

Returns: `color`

Example:

```less
no-alpha: shade(#007fff, 50%); 
with-alpha: shade(rgba(00,0,255,0.5), 50%); 
```

Output:

```css
no-alpha: #004080;
with-alpha: rgba(0, 0, 85, 0.75);
```

<span class="swatch" style="background:#007fff;color:#ffffff">#007fff</span> ➜ <span class="swatch" style="background:#004080;color:#ffffff">#004080</span>

### greyscale

> Remove all saturation from a color in the HSL color space; the same as calling `desaturate(@color, 100%)`.

Because the saturation is not affected by hue, the resulting color mapping may be somewhat dull or muddy; [`luma`](./color-channel#luma) may provide a better result as it extracts perceptual rather than linear brightness, for example `greyscale(#0000ff)` returns the same value as `greyscale(#00ff00)`, though they appear quite different in brightness to the human eye.

Parameters: `color`: A color object.

Returns: `color`

Example: `greyscale(hsl(90, 90%, 50%))`

Output: `hsl(90, 0%, 50%)`

<span class="swatch" style="background:#80f20d;color:#000000">#80f20d</span> ➜ <span class="swatch" style="background:#808080;color:#000000">#808080</span>

Notice that the generated grey looks darker than the original green, even though its lightness value is the same.

Compare with using `luma` (usage is different because `luma` returns a single value, not a color):

```less
@c: luma(hsl(90, 90%, 50%));
color: rgb(@c, @c, @c);
```

Output: `rgb(68.12251408%, 68.12251408%, 68.12251408%)`

<span class="swatch" style="background:#80f20d;color:#000000">#80f20d</span> ➜ <span class="swatch" style="background:#aeaeae;color:#000000">#aeaeae</span>

This time the grey's lightness looks about the same as the green, though its value is actually higher.

### contrast

> Choose which of two colors provides the greatest contrast with another.

This is useful for ensuring that a color is readable against a background, which is also useful for accessibility compliance. It picks the color with the larger [WCAG 2.1 contrast ratio](https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio), which compares gamma-corrected [luma](./color-channel#luma) values, not lightness. On a color only the browser knows, such as `var(--c)`, it is one relative color that makes the same choice in the browser: `color(from var(--c) srgb-linear …)`.

The light and dark parameters can be supplied in either order - the function will calculate their luma values and assign light and dark automatically, which means you can't use this function to select the *least* contrasting color by reversing the order.

Parameters:

* `color`: A color object to compare against.
* `dark`: optional - A designated dark color (defaults to black).
* `light`: optional - A designated light color (defaults to white).
* `threshold`: optional - A percentage 0-100% specifying where the transition from \"dark\" to \"light\" is, by luma instead of by contrast ratio. This is used to bias the contrast one way or another, for example to allow you to decide whether a 50% grey background should result in black or white text. You would generally set this lower for 'lighter' palettes, higher for 'darker' ones.

Returns: `color`

Example:

```less
p {
    a: contrast(#bbbbbb);
    b: contrast(#222222, #101010);
    c: contrast(#222222, #101010, #dddddd);
    d: contrast(hsl(90, 100%, 50%), #000000, #ffffff, 30%);
    e: contrast(hsl(90, 100%, 50%), #000000, #ffffff, 80%);
}
```

Output:

```css
p {
    a: #000000;
    b: #ffffff;
    c: #dddddd;
    d: #000000;
    e: #ffffff;
}
```
These examples use the above calculated colors for background and foreground; you can see that you never end up with white-on-white, nor black-on-black, though it's possible to use the threshold to permit lower-contrast outcomes, as in the last example:

<span class="swatch" style="background:#bbbbbb;color:#000000">#000000</span>
<span class="swatch" style="background:#222222;color:#ffffff">#ffffff</span>
<span class="swatch" style="background:#222222;color:#dddddd">#dddddd</span>
<span class="swatch" style="background:#80ff00;color:#000000">#000000</span>
<span class="swatch" style="background:#80ff00;color:#ffffff">#ffffff</span>

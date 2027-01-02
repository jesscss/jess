---
title: "Color Blending"
slug: "/functions/color-blending"
audiences:
  - less
origin: less
---
> These operations are _similar_ (though not necessarily identical) to the blend modes found in image editors like Photoshop, Fireworks, or GIMP, so you can use them to make your CSS colors match your images.

### multiply

> Multiply two colors. Corresponding RGB channels from each of the two colors are multiplied together then divided by 255. The result is a darker color.

Parameters:

* `color1`: A color object.
* `color2`: A color object.

Returns: `color`

**Examples**:

```less
multiply(#ff6600, #000000);
```
<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#000000;color:#ffffff">#000000</span>
<span class="swatch" style="background:#000000;color:#ffffff">#000000</span>

```less
multiply(#ff6600, #333333);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#333333;color:#ffffff">#333333</span>
<span class="swatch" style="background:#331400;color:#ffffff">#331400</span>

```less
multiply(#ff6600, #666666);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#666666;color:#ffffff">#666666</span>
<span class="swatch" style="background:#662900;color:#ffffff">#662900</span>

```less
multiply(#ff6600, #999999);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#999999;color:#ffffff">#999999</span>
<span class="swatch" style="background:#993d00;color:#ffffff">#993d00</span>

```less
multiply(#ff6600, #cccccc);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#cccccc;color:#000000">#cccccc</span>
<span class="swatch" style="background:#cc5200;color:#ffffff">#cc5200</span>

```less
multiply(#ff6600, #ffffff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ffffff;color:#000000">#ffffff</span>
<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>

```less
multiply(#ff6600, #ff0000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>

```less
multiply(#ff6600, #00ff00);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#00ff00;color:#ffffff">#00ff00</span>
<span class="swatch" style="background:#006600;color:#ffffff">#006600</span>

```less
multiply(#ff6600, #0000ff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#0000ff;color:#ffffff">#0000ff</span>
<span class="swatch" style="background:#000000;color:#ffffff">#000000</span>


### screen

> Do the opposite of `multiply`. The result is a brighter color.

Parameters:

* `color1`: A color object.
* `color2`: A color object.

Returns: `color`

Example:

```less
screen(#ff6600, #000000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#000000;color:#ffffff">#000000</span>
<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>

```less
screen(#ff6600, #333333);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#333333;color:#ffffff">#333333</span>
<span class="swatch" style="background:#ff8533;color:#ffffff">#ff8533</span>

```less
screen(#ff6600, #666666);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#666666;color:#ffffff">#666666</span>
<span class="swatch" style="background:#ffa366;color:#ffffff">#ffa366</span>

```less
screen(#ff6600, #999999);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#999999;color:#ffffff">#999999</span>
<span class="swatch" style="background:#ffc299;color:#000000">#ffc299</span>

```less
screen(#ff6600, #cccccc);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#cccccc;color:#000000">#cccccc</span>
<span class="swatch" style="background:#ffe0cc;color:#000000">#ffe0cc</span>

```less
screen(#ff6600, #ffffff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ffffff;color:#000000">#ffffff</span>
<span class="swatch" style="background:#ffffff;color:#000000">#ffffff</span>

```less
screen(#ff6600, #ff0000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>
<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>

```less
screen(#ff6600, #00ff00);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#00ff00;color:#ffffff">#00ff00</span>
<span class="swatch" style="background:#ffff00;color:#ffffff">#ffff00</span>

```less
screen(#ff6600, #0000ff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#0000ff;color:#ffffff">#0000ff</span>
<span class="swatch" style="background:#ff66ff;color:#000000">#ff66ff</span>


### overlay

> Combines the effects of both `multiply` and `screen`. Conditionally make light channels lighter and dark channels darker. **Note**: The results of the conditions are determined by the first color parameter.

Parameters:

* `color1`: A base color object. Also the determinant color to make the result lighter or darker.
* `color2`: A color object to _overlay_.

Returns: `color`

Example:

```less
overlay(#ff6600, #000000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#000000;color:#ffffff">#000000</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>

```less
overlay(#ff6600, #333333);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#333333;color:#ffffff">#333333</span>
<span class="swatch" style="background:#ff2900;color:#ffffff">#ff2900</span>

```less
overlay(#ff6600, #666666);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#666666;color:#ffffff">#666666</span>
<span class="swatch" style="background:#ff5200;color:#ffffff">#ff5200</span>

```less
overlay(#ff6600, #999999);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#999999;color:#ffffff">#999999</span>
<span class="swatch" style="background:#ff7a00;color:#ffffff">#ff7a00</span>

```less
overlay(#ff6600, #cccccc);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#cccccc;color:#000000">#cccccc</span>
<span class="swatch" style="background:#ffa300;color:#ffffff">#ffa300</span>

```less
overlay(#ff6600, #ffffff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ffffff;color:#000000">#ffffff</span>
<span class="swatch" style="background:#ffcc00;color:#ffffff">#ffcc00</span>

```less
overlay(#ff6600, #ff0000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>

```less
overlay(#ff6600, #00ff00);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#00ff00;color:#ffffff">#00ff00</span>
<span class="swatch" style="background:#ffcc00;color:#ffffff">#ffcc00</span>

```less
overlay(#ff6600, #0000ff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#0000ff;color:#ffffff">#0000ff</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>


### softlight

> Similar to `overlay` but avoids pure black resulting in pure black, and pure white resulting in pure white.

Parameters:

* `color1`: A color object to _soft light_ another.
* `color2`: A color object to be _soft lighten_.

Returns: `color`

Example:

```less
softlight(#ff6600, #000000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#000000;color:#ffffff">#000000</span>
<span class="swatch" style="background:#ff2900;color:#ffffff">#ff2900</span>

```less
softlight(#ff6600, #333333);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#333333;color:#ffffff">#333333</span>
<span class="swatch" style="background:#ff4100;color:#ffffff">#ff4100</span>

```less
softlight(#ff6600, #666666);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#666666;color:#ffffff">#666666</span>
<span class="swatch" style="background:#ff5a00;color:#ffffff">#ff5a00</span>

```less
softlight(#ff6600, #999999);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#999999;color:#ffffff">#999999</span>
<span class="swatch" style="background:#ff7200;color:#ffffff">#ff7200</span>

```less
softlight(#ff6600, #cccccc);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#cccccc;color:#000000">#cccccc</span>
<span class="swatch" style="background:#ff8a00;color:#ffffff">#ff8a00</span>

```less
softlight(#ff6600, #ffffff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ffffff;color:#000000">#ffffff</span>
<span class="swatch" style="background:#ffa100;color:#ffffff">#ffa100</span>

```less
softlight(#ff6600, #ff0000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>
<span class="swatch" style="background:#ff2900;color:#ffffff">#ff2900</span>

```less
softlight(#ff6600, #00ff00);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#00ff00;color:#ffffff">#00ff00</span>
<span class="swatch" style="background:#ffa100;color:#ffffff">#ffa100</span>

```less
softlight(#ff6600, #0000ff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#0000ff;color:#ffffff">#0000ff</span>
<span class="swatch" style="background:#ff2900;color:#ffffff">#ff2900</span>


### hardlight

> The same as `overlay` but with the color roles reversed.

Parameters:

* `color1`: A color object to _overlay_.
* `color2`: A base color object. Also the determinant color to make the result lighter or darker.

Returns: `color`

Example:

```less
hardlight(#ff6600, #000000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#000000;color:#ffffff">#000000</span>
<span class="swatch" style="background:#000000;color:#ffffff">#000000</span>

```less
hardlight(#ff6600, #333333);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#333333;color:#ffffff">#333333</span>
<span class="swatch" style="background:#662900;color:#ffffff">#662900</span>

```less
hardlight(#ff6600, #666666);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#666666;color:#ffffff">#666666</span>
<span class="swatch" style="background:#cc5200;color:#ffffff">#cc5200</span>

```less
hardlight(#ff6600, #999999);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#999999;color:#ffffff">#999999</span>
<span class="swatch" style="background:#ff8533;color:#ffffff">#ff8533</span>

```less
hardlight(#ff6600, #cccccc);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#cccccc;color:#000000">#cccccc</span>
<span class="swatch" style="background:#ffc299;color:#ffffff">#ffc299</span>

```less
hardlight(#ff6600, #ffffff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ffffff;color:#000000">#ffffff</span>
<span class="swatch" style="background:#ffffff;color:#000000">#ffffff</span>

```less
hardlight(#ff6600, #ff0000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>

```less
hardlight(#ff6600, #00ff00);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#00ff00;color:#ffffff">#00ff00</span>
<span class="swatch" style="background:#00ff00;color:#ffffff">#00ff00</span>

```less
hardlight(#ff6600, #0000ff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#0000ff;color:#ffffff">#0000ff</span>
<span class="swatch" style="background:#0000ff;color:#ffffff">#0000ff</span>


### difference

> Subtracts the second color from the first color on a channel-by-channel basis. Negative values are inverted. Subtracting black results in no change; subtracting white results in color inversion.

Parameters:

* `color1`: A color object to act as the minuend.
* `color2`: A color object to act as the subtrahend.

Returns: `color`

Example:

```less
difference(#ff6600, #000000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#000000;color:#ffffff">#000000</span>
<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>

```less
difference(#ff6600, #333333);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#333333;color:#ffffff">#333333</span>
<span class="swatch" style="background:#cc3333;color:#ffffff">#cc3333</span>

```less
difference(#ff6600, #666666);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#666666;color:#ffffff">#666666</span>
<span class="swatch" style="background:#990066;color:#ffffff">#990066</span>

```less
difference(#ff6600, #999999);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#999999;color:#ffffff">#999999</span>
<span class="swatch" style="background:#663399;color:#ffffff">#663399</span>

```less
difference(#ff6600, #cccccc);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#cccccc;color:#000000">#cccccc</span>
<span class="swatch" style="background:#3366cc;color:#ffffff">#3366cc</span>

```less
difference(#ff6600, #ffffff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ffffff;color:#000000">#ffffff</span>
<span class="swatch" style="background:#0099ff;color:#ffffff">#0099ff</span>

```less
difference(#ff6600, #ff0000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>
<span class="swatch" style="background:#006600;color:#ffffff">#006600</span>

```less
difference(#ff6600, #00ff00);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#00ff00;color:#ffffff">#00ff00</span>
<span class="swatch" style="background:#ff9900;color:#ffffff">#ff9900</span>

```less
difference(#ff6600, #0000ff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#0000ff;color:#ffffff">#0000ff</span>
<span class="swatch" style="background:#ff66ff;color:#000000">#ff66ff</span>


### exclusion

> A similar effect to `difference` with lower contrast.

Parameters:

* `color1`: A color object to act as the minuend.
* `color2`: A color object to act as the subtrahend.

Returns: `color`

Example:

```less
exclusion(#ff6600, #000000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#000000;color:#ffffff">#000000</span>
<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>

```less
exclusion(#ff6600, #333333);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#333333;color:#ffffff">#333333</span>
<span class="swatch" style="background:#cc7033;color:#ffffff">#cc7033</span>

```less
exclusion(#ff6600, #666666);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#666666;color:#ffffff">#666666</span>
<span class="swatch" style="background:#997a66;color:#ffffff">#997a66</span>

```less
exclusion(#ff6600, #999999);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#999999;color:#ffffff">#999999</span>
<span class="swatch" style="background:#668599;color:#ffffff">#668599</span>

```less
exclusion(#ff6600, #cccccc);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#cccccc;color:#000000">#cccccc</span>
<span class="swatch" style="background:#338fcc;color:#ffffff">#338fcc</span>

```less
exclusion(#ff6600, #ffffff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ffffff;color:#000000">#ffffff</span>
<span class="swatch" style="background:#0099ff;color:#ffffff">#0099ff</span>

```less
exclusion(#ff6600, #ff0000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>
<span class="swatch" style="background:#006600;color:#ffffff">#006600</span>

```less
exclusion(#ff6600, #00ff00);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#00ff00;color:#ffffff">#00ff00</span>
<span class="swatch" style="background:#ff9900;color:#ffffff">#ff9900</span>

```less
exclusion(#ff6600, #0000ff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#0000ff;color:#ffffff">#0000ff</span>
<span class="swatch" style="background:#ff66ff;color:#000000">#ff66ff</span>


### average

> Compute the average of two colors on a per-channel (RGB) basis.

Parameters:

* `color1`: A color object.
* `color2`: A color object.

Returns: `color`

Example:

```less
average(#ff6600, #000000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#000000;color:#ffffff">#000000</span>
<span class="swatch" style="background:#803300;color:#ffffff">#803300</span>

```less
average(#ff6600, #333333);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#333333;color:#ffffff">#333333</span>
<span class="swatch" style="background:#994d1a;color:#ffffff">#994d1a</span>

```less
average(#ff6600, #666666);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#666666;color:#ffffff">#666666</span>
<span class="swatch" style="background:#b36633;color:#ffffff">#b36633</span>

```less
average(#ff6600, #999999);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#999999;color:#ffffff">#999999</span>
<span class="swatch" style="background:#cc804d;color:#ffffff">#cc804d</span>

```less
average(#ff6600, #cccccc);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#cccccc;color:#000000">#cccccc</span>
<span class="swatch" style="background:#e69966;color:#ffffff">#e69966</span>

```less
average(#ff6600, #ffffff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ffffff;color:#000000">#ffffff</span>
<span class="swatch" style="background:#ffb380;color:#000000">#ffb380</span>

```less
average(#ff6600, #ff0000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>
<span class="swatch" style="background:#ff3300;color:#ffffff">#ff3300</span>

```less
average(#ff6600, #00ff00);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#00ff00;color:#ffffff">#00ff00</span>
<span class="swatch" style="background:#80b300;color:#ffffff">#80b300</span>

```less
average(#ff6600, #0000ff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#0000ff;color:#ffffff">#0000ff</span>
<span class="swatch" style="background:#803380;color:#ffffff">#803380</span>

### negation

> Do the opposite effect to `difference`.

The result is a brighter color. **Note**: The _opposite_ effect doesn't mean the _inverted_ effect as resulting from an _addition_ operation.

Parameters:

* `color1`: A color object to act as the minuend.
* `color2`: A color object to act as the subtrahend.

Returns: `color`

Example:

```less
negation(#ff6600, #000000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#000000;color:#ffffff">#000000</span>
<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>

```less
negation(#ff6600, #333333);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#333333;color:#ffffff">#333333</span>
<span class="swatch" style="background:#cc9933;color:#ffffff">#cc9933</span>

```less
negation(#ff6600, #666666);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#666666;color:#ffffff">#666666</span>
<span class="swatch" style="background:#99cc66;color:#ffffff">#99cc66</span>

```less
negation(#ff6600, #999999);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#999999;color:#ffffff">#999999</span>
<span class="swatch" style="background:#66ff99;color:#ffffff">#66ff99</span>

```less
negation(#ff6600, #cccccc);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#cccccc;color:#000000">#cccccc</span>
<span class="swatch" style="background:#33cccc;color:#ffffff">#33cccc</span>

```less
negation(#ff6600, #ffffff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ffffff;color:#000000">#ffffff</span>
<span class="swatch" style="background:#0099ff;color:#ffffff">#0099ff</span>

```less
negation(#ff6600, #ff0000);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#ff0000;color:#ffffff">#ff0000</span>
<span class="swatch" style="background:#006600;color:#ffffff">#006600</span>

```less
negation(#ff6600, #00ff00);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#00ff00;color:#ffffff">#00ff00</span>
<span class="swatch" style="background:#ff9900;color:#ffffff">#ff9900</span>

```less
negation(#ff6600, #0000ff);
```

<span class="swatch" style="background:#ff6600;color:#ffffff">#ff6600</span>
<span class="swatch" style="background:#0000ff;color:#ffffff">#0000ff</span>
<span class="swatch" style="background:#ff66ff;color:#ffffff">#ff66ff</span>

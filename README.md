# Smart Filler

Chrome extension that fills forms with type-aware fake data and fixes the values that the page rejects.

## Install

1. Download `smart-filler-1.2.0.zip` from this repository and unzip it into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder.
4. Open a page with a form and press `Alt+Shift+F`, or click the extension icon.

To update, replace the files in that folder with the new version and click the reload icon on the extension card.

## Phone numbers

When a country code sits beside a phone field, Smart Filler fills a number that is valid for that country. A number that does not suit the selected country is replaced, including one that was already in the field. Without a country code, the number follows the locale set in the extension options.

Validation uses [libphonenumber-js](https://gitlab.com/catamphetamine/libphonenumber-js) 1.13.14 (MIT), bundled in `vendor/`.

## Development

Load this folder itself with **Load unpacked** to work on the source.

Run the browser tests (Google Chrome is required):

```sh
cd test
npm install
npm test
```

To release, raise `version` in `manifest.json`, run `./pack.sh`, remove the previous ZIP and update the file name in the install steps.
